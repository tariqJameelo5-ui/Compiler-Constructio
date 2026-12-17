(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.TariqSemantic = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const NUMERIC_TYPES = new Set(['int', 'float', 'double', 'char', 'bool']);

  function analyze(ast) {
    const errors = [];
    const warnings = [];
    const symbols = [];

    // functions: Map<name, Array<FunctionEntry>>
    const functions = new Map();
    // classes: Map<name, ClassInfo>
    const classes = new Map();

    const scopeStack = [];

    function pushScope(label) {
      scopeStack.push({ label, vars: new Map() });
    }

    function popScope() {
      scopeStack.pop();
    }

    function currentScope() {
      return scopeStack[scopeStack.length - 1];
    }

    function declareVar(entry) {
      const scope = currentScope();
      if (scope.vars.has(entry.name)) {
        addError(`Redeclaration of variable '${entry.name}' in scope '${scope.label}'`, entry.line, entry.col);
        return false;
      }
      scope.vars.set(entry.name, entry);
      symbols.push({
        name: entry.name,
        kind: entry.isArray ? 'array' : (entry.isParam ? 'param' : 'variable'),
        type: entry.isConst ? `const ${entry.type}` : entry.type,
        scope: scope.label,
        line: entry.line
      });
      return true;
    }

    function lookupVar(name) {
      for (let i = scopeStack.length - 1; i >= 0; i--) {
        if (scopeStack[i].vars.has(name)) {
          return scopeStack[i].vars.get(name);
        }
      }
      return null;
    }

    function addError(message, line, col) {
      errors.push({ phase: 'Semantic', message, line: line || 1, col: col || 1 });
    }

    function addWarning(message, line, col) {
      warnings.push({ phase: 'Semantic', message, line: line || 1, col: col || 1 });
    }

    function isNumeric(type) {
      return NUMERIC_TYPES.has(type);
    }

    function isClassType(type) {
      return classes.has(type);
    }

    function isDerivedFrom(childType, baseType) {
      let cur = classes.get(childType);
      const seen = new Set();
      while (cur && cur.baseClass && !seen.has(cur.name)) {
        seen.add(cur.name);
        if (cur.baseClass === baseType) return true;
        cur = classes.get(cur.baseClass);
      }
      return false;
    }

    function isCompatible(targetType, sourceType) {
      if (!targetType || !sourceType || targetType === 'unknown' || sourceType === 'unknown') return true;
      if (targetType === sourceType) return true;
      if (isNumeric(targetType) && isNumeric(sourceType)) return true;
      if (isDerivedFrom(sourceType, targetType)) return true;
      return false;
    }

    function promoteTypes(t1, t2) {
      if (t1 === 'string' || t2 === 'string') return 'string';
      if (t1 === 'double' || t2 === 'double') return 'double';
      if (t1 === 'float' || t2 === 'float') return 'float';
      if (t1 === 'int' || t2 === 'int') return 'int';
      if (t1 === 'char' || t2 === 'char') return 'char';
      return 'bool';
    }

    function signatureMatches(paramsA, paramsB) {
      if (paramsA.length !== paramsB.length) return false;
      for (let i = 0; i < paramsA.length; i++) {
        if (paramsA[i].type !== paramsB[i].type || paramsA[i].isArray !== paramsB[i].isArray) {
          return false;
        }
      }
      return true;
    }

    function scoreOverload(params, argTypes) {
      if (params.length !== argTypes.length) return -1;
      let score = 0;
      for (let i = 0; i < params.length; i++) {
        const pt = params[i].type;
        const at = argTypes[i];
        if (at === 'unknown') {
          score += 1;
        } else if (pt === at) {
          score += 3;
        } else if (isCompatible(pt, at)) {
          score += 1;
        } else {
          return -1;
        }
      }
      return score;
    }

    function resolveOverload(candidates, argTypes) {
      let best = null;
      let bestScore = -1;
      for (const c of candidates) {
        const s = scoreOverload(c.params, argTypes);
        if (s > bestScore) {
          bestScore = s;
          best = c;
        }
      }
      return best;
    }

    function lookupFieldInHierarchy(className, fieldName) {
      let cur = classes.get(className);
      const seen = new Set();
      while (cur && !seen.has(cur.name)) {
        seen.add(cur.name);
        if (cur.fields.has(fieldName)) {
          return { field: cur.fields.get(fieldName), owner: cur.name };
        }
        cur = cur.baseClass ? classes.get(cur.baseClass) : null;
      }
      return null;
    }

    function collectMethodsInHierarchy(className, methodName) {
      const results = [];
      let cur = classes.get(className);
      const seen = new Set();
      while (cur && !seen.has(cur.name)) {
        seen.add(cur.name);
        if (cur.methods.has(methodName)) {
          for (const m of cur.methods.get(methodName)) {
            // If derived class already added exact same signature, skip base override
            const shadowed = results.some((r) => signatureMatches(r.method.params, m.params));
            if (!shadowed) {
              results.push({ method: m, owner: cur.name });
            }
          }
        }
        cur = cur.baseClass ? classes.get(cur.baseClass) : null;
      }
      return results;
    }

    function canAccessMember(access, ownerClassName) {
      if (access === 'public') return true;
      if (!currentClass) return false;
      if (currentClass.name === ownerClassName) return true;
      if (access === 'protected' && isDerivedFrom(currentClass.name, ownerClassName)) {
        return true;
      }
      return false;
    }

    let loopDepth = 0;
    let currentFunction = null;
    let currentClass = null;

    pushScope('global');

    // Pass 1: register classes/structs and top-level functions
    for (const decl of ast.declarations) {
      if (decl.kind === 'ClassDecl') {
        if (classes.has(decl.name)) {
          addError(`Redefinition of ${decl.classKind} '${decl.name}'`, decl.line, decl.col);
          continue;
        }
        if (decl.baseClass && !classes.has(decl.baseClass)) {
          addError(`Base class '${decl.baseClass}' must be declared before '${decl.name}'`, decl.line, decl.col);
        }

        const fieldMap = new Map();
        for (const f of decl.fields) {
          if (fieldMap.has(f.name)) {
            addError(`Duplicate field '${f.name}' in '${decl.name}'`, f.line, f.col);
          } else {
            fieldMap.set(f.name, f);
            symbols.push({
              name: `${decl.name}::${f.name}`,
              kind: 'field',
              type: `${f.access} ${f.type}`,
              scope: `class:${decl.name}`,
              line: f.line
            });
          }
        }

        const methodMap = new Map();
        decl.methods.forEach((m, idx) => {
          const mangled = `${decl.name}::${m.name}#${idx}`;
          m.mangledName = mangled;
          const list = methodMap.get(m.name) || [];
          const dup = list.find((existing) => signatureMatches(existing.params, m.params));
          if (dup) {
            if (!m.isPrototype && dup.isPrototype) {
              dup.body = m.body;
              dup.isPrototype = false;
              m.mangledName = dup.mangledName;
            } else if (!m.isPrototype && !dup.isPrototype) {
              addError(`Duplicate method '${decl.name}::${m.name}' with identical parameters`, m.line, m.col);
            }
          } else {
            list.push(m);
            methodMap.set(m.name, list);
            symbols.push({
              name: `${decl.name}::${m.name}`,
              kind: 'method',
              type: `${m.access} ${m.returnType}(${m.params.map((p) => p.type).join(', ')})`,
              scope: `class:${decl.name}`,
              line: m.line
            });
          }
        });

        decl.constructors.forEach((c, idx) => {
          c.mangledName = `${decl.name}::ctor#${idx}`;
          symbols.push({
            name: `${decl.name}::${decl.name}`,
            kind: 'constructor',
            type: `${c.access} (${c.params.map((p) => p.type).join(', ')})`,
            scope: `class:${decl.name}`,
            line: c.line
          });
        });

        classes.set(decl.name, {
          name: decl.name,
          classKind: decl.classKind,
          baseClass: decl.baseClass,
          baseAccess: decl.baseAccess,
          fields: fieldMap,
          methods: methodMap,
          constructors: decl.constructors,
          decl
        });

        symbols.push({
          name: decl.name,
          kind: decl.classKind,
          type: decl.baseClass ? `${decl.classKind} : ${decl.baseClass}` : decl.classKind,
          scope: 'global',
          line: decl.line
        });
      } else if (decl.kind === 'FunctionDecl') {
        const list = functions.get(decl.name) || [];
        const dup = list.find((existing) => signatureMatches(existing.params, decl.params));
        if (dup) {
          if (!decl.isPrototype && dup.isPrototype) {
            dup.body = decl.body;
            dup.isPrototype = false;
            decl.mangledName = dup.mangledName;
          } else if (!decl.isPrototype && !dup.isPrototype) {
            addError(`Duplicate definition of function '${decl.name}' with same parameters`, decl.line, decl.col);
          }
        } else {
          const mangled = decl.name === 'main' ? 'main' : `${decl.name}#${list.length}`;
          decl.mangledName = mangled;
          list.push(decl);
          functions.set(decl.name, list);
          symbols.push({
            name: decl.name,
            kind: 'function',
            type: `${decl.returnType}(${decl.params.map((p) => p.type + (p.isArray ? '[]' : '')).join(', ')})`,
            scope: 'global',
            line: decl.line
          });
        }
      }
    }

    // Pass 2: check globals, class members, and function bodies
    for (const decl of ast.declarations) {
      if (decl.kind === 'VarDeclList') {
        analyzeVarDeclList(decl);
      } else if (decl.kind === 'ClassDecl') {
        analyzeClass(decl);
      } else if (decl.kind === 'FunctionDecl' && !decl.isPrototype) {
        analyzeFunction(decl);
      }
    }

    const mainList = functions.get('main');
    if (!mainList || mainList.every((fn) => fn.isPrototype)) {
      addError("Entry point 'int main()' is missing", 1, 1);
    }

    function analyzeClass(clsDecl) {
      const info = classes.get(clsDecl.name);
      if (!info) return;
      currentClass = info;

      for (const f of clsDecl.fields) {
        if (f.initializer) {
          if (f.initializer.kind === 'ArrayInitializer') {
            for (const el of f.initializer.elements) {
              analyzeExpression(el);
            }
          } else {
            const initType = analyzeExpression(f.initializer);
            if (!isCompatible(f.type, initType)) {
              addError(`Cannot initialize field '${f.type} ${f.name}' with '${initType}'`, f.line, f.col);
            }
          }
        }
      }

      for (const ctor of clsDecl.constructors) {
        pushScope(`ctor:${clsDecl.name}`);
        currentFunction = { name: clsDecl.name, returnType: 'void', isConstructor: true };
        for (const p of ctor.params) {
          declareVar({
            name: p.name,
            type: p.type,
            isConst: p.isConst,
            isArray: p.isArray,
            isParam: true,
            line: p.line,
            col: p.col
          });
        }
        for (const init of ctor.memberInits) {
          if (init.kind === 'BaseCtorInit') {
            init.resolvedCtor = resolveConstructorCall(clsDecl.baseClass, init.args, init.line, init.col);
            continue;
          }
          const found = lookupFieldInHierarchy(clsDecl.name, init.field);
          if (!found) {
            addError(`Unknown member '${init.field}' in constructor initializer list`, init.line, init.col);
          } else {
            const valType = analyzeExpression(init.value);
            if (!isCompatible(found.field.type, valType)) {
              addError(`Incompatible type '${valType}' for member '${init.field}' (${found.field.type})`, init.line, init.col);
            }
          }
        }
        if (ctor.body) {
          for (const stmt of ctor.body.statements) {
            analyzeStatement(stmt);
          }
        }
        currentFunction = null;
        popScope();
      }

      for (const m of clsDecl.methods) {
        if (m.isPrototype) continue;
        currentFunction = m;
        pushScope(`method:${clsDecl.name}::${m.name}`);
        for (const p of m.params) {
          declareVar({
            name: p.name,
            type: p.type,
            isConst: p.isConst,
            isArray: p.isArray,
            isParam: true,
            line: p.line,
            col: p.col
          });
        }
        if (m.body) {
          for (const stmt of m.body.statements) {
            analyzeStatement(stmt);
          }
        }
        popScope();
        currentFunction = null;
      }

      currentClass = null;
    }

    function analyzeFunction(fn) {
      currentFunction = fn;
      pushScope(`fn:${fn.name}`);
      for (const p of fn.params) {
        declareVar({
          name: p.name,
          type: p.type,
          isConst: p.isConst,
          isArray: p.isArray,
          isParam: true,
          line: p.line,
          col: p.col
        });
      }
      if (fn.body) {
        for (const stmt of fn.body.statements) {
          analyzeStatement(stmt);
        }
      }
      popScope();
      currentFunction = null;
    }

    function resolveConstructorCall(className, args, line, col) {
      const info = classes.get(className);
      if (!info) return null;
      const argTypes = args.map((a) => analyzeExpression(a));
      if (info.constructors.length === 0) {
        if (args.length > 0) {
          addError(`No matching constructor for '${className}(${argTypes.join(', ')})'`, line, col);
        }
        return null;
      }
      const match = resolveOverload(info.constructors, argTypes);
      if (!match) {
        addError(`No matching constructor for '${className}(${argTypes.join(', ')})'`, line, col);
        return null;
      }
      if (!canAccessMember(match.access, className)) {
        addError(`Constructor of '${className}' is ${match.access}`, line, col);
      }
      return match.mangledName;
    }

    function analyzeVarDeclList(declList) {
      for (const d of declList.declarators) {
        if (d.arraySize) {
          const szType = analyzeExpression(d.arraySize);
          if (!isNumeric(szType)) {
            addError(`Array size for '${d.name}' must be an integer expression`, d.line, d.col);
          }
        }

        if (d.isClassType && !d.isArray) {
          if (d.ctorArgs !== null) {
            d.resolvedCtor = resolveConstructorCall(d.type, d.ctorArgs, d.line, d.col);
          } else if (d.initializer) {
            const initType = analyzeExpression(d.initializer);
            if (!isCompatible(d.type, initType)) {
              addError(`Cannot initialize '${d.type}' variable '${d.name}' with '${initType}'`, d.line, d.col);
            }
          } else {
            // Default constructor if class has constructors
            const info = classes.get(d.type);
            if (info && info.constructors.length > 0) {
              const defCtor = info.constructors.find((c) => c.params.length === 0);
              if (!defCtor) {
                addError(`No default constructor for class '${d.type}'`, d.line, d.col);
              } else {
                d.resolvedCtor = defCtor.mangledName;
              }
            }
          }
        } else if (d.initializer) {
          if (d.initializer.kind === 'ArrayInitializer') {
            for (const el of d.initializer.elements) {
              const elType = analyzeExpression(el);
              if (!isCompatible(d.type, elType)) {
                addError(`Incompatible array element type '${elType}' for '${d.type} ${d.name}[]'`, el.line, el.col);
              }
            }
          } else {
            const initType = analyzeExpression(d.initializer);
            if (!isCompatible(d.type, initType)) {
              addError(`Cannot initialize '${d.type}' variable '${d.name}' with '${initType}'`, d.line, d.col);
            }
          }
        } else if (d.isConst) {
          addError(`Const variable '${d.name}' must be initialized`, d.line, d.col);
        }

        declareVar({
          name: d.name,
          type: d.type,
          isConst: d.isConst,
          isClassType: Boolean(d.isClassType),
          isArray: d.isArray,
          isParam: false,
          line: d.line,
          col: d.col
        });
      }
    }

    function analyzeStatement(stmt) {
      if (!stmt) return;
      switch (stmt.kind) {
        case 'EmptyStmt':
          break;
        case 'Block':
          pushScope(`${currentFunction ? 'fn:' + currentFunction.name : 'global'}:block@${stmt.line}`);
          for (const s of stmt.statements) {
            analyzeStatement(s);
          }
          popScope();
          break;
        case 'VarDeclList':
          analyzeVarDeclList(stmt);
          break;
        case 'ExprStmt':
          analyzeExpression(stmt.expression);
          break;
        case 'CoutStmt':
          for (const item of stmt.items) {
            if (item.kind !== 'Endl') {
              analyzeExpression(item);
            }
          }
          break;
        case 'CinStmt':
          for (const target of stmt.targets) {
            analyzeExpression(target);
          }
          break;
        case 'IfStmt':
          analyzeExpression(stmt.condition);
          analyzeStatement(stmt.consequent);
          if (stmt.alternate) analyzeStatement(stmt.alternate);
          break;
        case 'WhileStmt':
        case 'DoWhileStmt':
          analyzeExpression(stmt.condition);
          loopDepth++;
          analyzeStatement(stmt.body);
          loopDepth--;
          break;
        case 'ForStmt':
          pushScope(`for@${stmt.line}`);
          if (stmt.init) analyzeStatement(stmt.init);
          if (stmt.condition) analyzeExpression(stmt.condition);
          if (stmt.update) analyzeExpression(stmt.update);
          loopDepth++;
          analyzeStatement(stmt.body);
          loopDepth--;
          popScope();
          break;
        case 'BreakStmt':
          if (loopDepth === 0) {
            addError("'break' statement not inside a loop", stmt.line, stmt.col);
          }
          break;
        case 'ContinueStmt':
          if (loopDepth === 0) {
            addError("'continue' statement not inside a loop", stmt.line, stmt.col);
          }
          break;
        case 'ReturnStmt':
          if (!currentFunction) {
            addError("'return' outside of function", stmt.line, stmt.col);
            break;
          }
          if (currentFunction.returnType === 'void') {
            if (stmt.value) {
              addError(`Void function '${currentFunction.name}' should not return a value`, stmt.line, stmt.col);
              analyzeExpression(stmt.value);
            }
          } else if (stmt.value) {
            const retType = analyzeExpression(stmt.value);
            if (!isCompatible(currentFunction.returnType, retType)) {
              addError(
                `Return type '${retType}' does not match function '${currentFunction.name}' return type '${currentFunction.returnType}'`,
                stmt.line,
                stmt.col
              );
            }
          } else {
            addWarning(`Non-void function '${currentFunction.name}' returns without a value`, stmt.line, stmt.col);
          }
          break;
      }
    }

    function analyzeExpression(expr) {
      if (!expr) return 'unknown';
      switch (expr.kind) {
        case 'Literal':
          return expr.valueType;

        case 'ThisExpr':
          if (!currentClass) {
            addError("'this' can only be used inside a class method or constructor", expr.line, expr.col);
            return 'unknown';
          }
          return currentClass.name;

        case 'Identifier': {
          const sym = lookupVar(expr.name);
          if (sym) {
            return sym.type;
          }
          if (currentClass) {
            const fld = lookupFieldInHierarchy(currentClass.name, expr.name);
            if (fld) {
              if (!canAccessMember(fld.field.access, fld.owner)) {
                addError(`Cannot access ${fld.field.access} field '${expr.name}' of '${fld.owner}'`, expr.line, expr.col);
              }
              expr.isMemberField = true;
              expr.fieldType = fld.field.type;
              return fld.field.type;
            }
          }
          addError(`Undeclared identifier '${expr.name}'`, expr.line, expr.col);
          return 'unknown';
        }

        case 'MemberAccess': {
          const objType = analyzeExpression(expr.object);
          if (objType === 'unknown') return 'unknown';
          if (!isClassType(objType)) {
            addError(`Member access '.${expr.member}' on non-class type '${objType}'`, expr.line, expr.col);
            return 'unknown';
          }
          const found = lookupFieldInHierarchy(objType, expr.member);
          if (!found) {
            addError(`Class '${objType}' has no member named '${expr.member}'`, expr.line, expr.col);
            return 'unknown';
          }
          if (!canAccessMember(found.field.access, found.owner)) {
            addError(`Cannot access ${found.field.access} member '${expr.member}' of class '${found.owner}'`, expr.line, expr.col);
          }
          expr.resolvedType = found.field.type;
          return found.field.type;
        }

        case 'MethodCallExpr': {
          const objType = analyzeExpression(expr.object);
          const argTypes = expr.args.map((a) => analyzeExpression(a));
          if (objType === 'unknown') return 'unknown';
          if (!isClassType(objType)) {
            addError(`Method call '.${expr.method}()' on non-class type '${objType}'`, expr.line, expr.col);
            return 'unknown';
          }
          const candidates = collectMethodsInHierarchy(objType, expr.method);
          if (candidates.length === 0) {
            addError(`Class '${objType}' has no method named '${expr.method}'`, expr.line, expr.col);
            return 'unknown';
          }
          const matched = resolveOverload(
            candidates.map((c) => c.method),
            argTypes
          );
          if (!matched) {
            addError(
              `No matching overload for '${objType}::${expr.method}(${argTypes.join(', ')})'`,
              expr.line,
              expr.col
            );
            return 'unknown';
          }
          const ownerEntry = candidates.find((c) => c.method === matched);
          if (!canAccessMember(matched.access, ownerEntry.owner)) {
            addError(
              `Cannot call ${matched.access} method '${expr.method}' of class '${ownerEntry.owner}'`,
              expr.line,
              expr.col
            );
          }
          expr.resolvedMethod = matched.mangledName;
          expr.resolvedReturnType = matched.returnType;
          expr.ownerClass = objType;
          return matched.returnType;
        }

        case 'ConstructExpr': {
          if (!isClassType(expr.className)) {
            addError(`Unknown class '${expr.className}'`, expr.line, expr.col);
            return 'unknown';
          }
          expr.resolvedCtor = resolveConstructorCall(expr.className, expr.args, expr.line, expr.col);
          return expr.className;
        }

        case 'ArrayAccess': {
          let arrType = 'unknown';
          let isArrayOrStr = false;
          if (expr.target) {
            if (expr.target.kind === 'Identifier') {
              const sym = lookupVar(expr.target.name);
              if (sym) {
                arrType = sym.type;
                isArrayOrStr = sym.isArray || sym.type === 'string';
              } else if (currentClass) {
                const fld = lookupFieldInHierarchy(currentClass.name, expr.target.name);
                if (fld) {
                  arrType = fld.field.type;
                  isArrayOrStr = fld.field.isArray || fld.field.type === 'string';
                  expr.target.isMemberField = true;
                } else {
                  addError(`Undeclared array '${expr.target.name}'`, expr.line, expr.col);
                }
              } else {
                addError(`Undeclared array '${expr.target.name}'`, expr.line, expr.col);
              }
            } else {
              arrType = analyzeExpression(expr.target);
              isArrayOrStr = true;
            }
          }
          if (arrType !== 'unknown' && !isArrayOrStr) {
            addError(`Target is not an array or string`, expr.line, expr.col);
          }
          const idxType = analyzeExpression(expr.index);
          if (!isNumeric(idxType) && idxType !== 'unknown') {
            addError(`Array index must be numeric, got '${idxType}'`, expr.index.line, expr.index.col);
          }
          return arrType === 'string' ? 'char' : arrType;
        }

        case 'AssignExpr': {
          const targetType = analyzeExpression(expr.target);
          if (expr.target.kind === 'Identifier') {
            const sym = lookupVar(expr.target.name);
            if (sym && sym.isConst) {
              addError(`Cannot assign to const variable '${expr.target.name}'`, expr.line, expr.col);
            }
          }
          const valType = analyzeExpression(expr.value);
          if (!isCompatible(targetType, valType)) {
            addError(`Cannot assign '${valType}' to '${targetType}'`, expr.line, expr.col);
          }
          return targetType;
        }

        case 'UpdateExpr': {
          if (expr.operand.kind === 'Identifier') {
            const sym = lookupVar(expr.operand.name);
            if (sym && sym.isConst) {
              addError(`Cannot modify const variable '${expr.operand.name}'`, expr.line, expr.col);
            }
          }
          return analyzeExpression(expr.operand);
        }

        case 'UnaryExpr': {
          const opType = analyzeExpression(expr.operand);
          if (expr.operator === '!') return 'bool';
          return opType;
        }

        case 'BinaryExpr': {
          const leftType = analyzeExpression(expr.left);
          const rightType = analyzeExpression(expr.right);
          if (['==', '!=', '<', '<=', '>', '>=', '&&', '||'].includes(expr.operator)) {
            return 'bool';
          }
          if (expr.operator === '+' && (leftType === 'string' || rightType === 'string')) {
            return 'string';
          }
          return promoteTypes(leftType, rightType);
        }

        case 'CallExpr': {
          const argTypes = expr.args.map((a) => analyzeExpression(a));

          // Check implicit member method call inside a class first
          if (currentClass) {
            const methodCandidates = collectMethodsInHierarchy(currentClass.name, expr.callee);
            if (methodCandidates.length > 0) {
              const matched = resolveOverload(
                methodCandidates.map((c) => c.method),
                argTypes
              );
              if (matched) {
                expr.isMemberMethod = true;
                expr.resolvedMethod = matched.mangledName;
                expr.resolvedReturnType = matched.returnType;
                return matched.returnType;
              }
            }
          }

          const overloads = functions.get(expr.callee);
          if (!overloads) {
            addError(`Call to undeclared function '${expr.callee}'`, expr.line, expr.col);
            return 'unknown';
          }
          const matched = resolveOverload(overloads, argTypes);
          if (!matched) {
            addError(
              `No matching function call for '${expr.callee}(${argTypes.join(', ')})'`,
              expr.line,
              expr.col
            );
            return 'unknown';
          }
          expr.resolvedFunction = matched.mangledName;
          expr.resolvedReturnType = matched.returnType;
          return matched.returnType;
        }
      }
      return 'unknown';
    }

    return { errors, warnings, symbols, functions: Array.from(functions.keys()), classes: Array.from(classes.keys()) };
  }

  return { analyze };
});
