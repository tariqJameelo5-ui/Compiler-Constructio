(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.TariqIR = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function optimizeConstants(node, stats) {
    if (!node || typeof node !== 'object') return node;
    if (Array.isArray(node)) {
      return node.map((item) => optimizeConstants(item, stats));
    }

    const copy = {};
    for (const key of Object.keys(node)) {
      copy[key] = optimizeConstants(node[key], stats);
    }

    if (copy.kind === 'UnaryExpr' && copy.operand && copy.operand.kind === 'Literal') {
      const v = copy.operand.value;
      const vt = copy.operand.valueType;
      if (copy.operator === '-' && (vt === 'int' || vt === 'double' || vt === 'float')) {
        stats.foldedCount++;
        return { kind: 'Literal', valueType: vt, value: -v, line: copy.line, col: copy.col };
      }
      if (copy.operator === '+' && (vt === 'int' || vt === 'double' || vt === 'float')) {
        stats.foldedCount++;
        return { kind: 'Literal', valueType: vt, value: +v, line: copy.line, col: copy.col };
      }
      if (copy.operator === '!') {
        stats.foldedCount++;
        return { kind: 'Literal', valueType: 'bool', value: !v, line: copy.line, col: copy.col };
      }
    }

    if (
      copy.kind === 'BinaryExpr' &&
      copy.left &&
      copy.right &&
      copy.left.kind === 'Literal' &&
      copy.right.kind === 'Literal'
    ) {
      const a = copy.left.value;
      const b = copy.right.value;
      const tA = copy.left.valueType;
      const tB = copy.right.valueType;
      const bothInt = tA === 'int' && tB === 'int';
      const bothNum =
        ['int', 'float', 'double', 'bool', 'char'].includes(tA) &&
        ['int', 'float', 'double', 'bool', 'char'].includes(tB);

      if (copy.operator === '+' && (tA === 'string' || tB === 'string')) {
        stats.foldedCount++;
        return { kind: 'Literal', valueType: 'string', value: String(a) + String(b), line: copy.line, col: copy.col };
      }

      if (bothNum) {
        const na = typeof a === 'boolean' ? (a ? 1 : 0) : typeof a === 'string' ? a.charCodeAt(0) : Number(a);
        const nb = typeof b === 'boolean' ? (b ? 1 : 0) : typeof b === 'string' ? b.charCodeAt(0) : Number(b);
        const resType = bothInt ? 'int' : 'double';

        switch (copy.operator) {
          case '+': stats.foldedCount++; return { kind: 'Literal', valueType: resType, value: na + nb, line: copy.line, col: copy.col };
          case '-': stats.foldedCount++; return { kind: 'Literal', valueType: resType, value: na - nb, line: copy.line, col: copy.col };
          case '*': stats.foldedCount++; return { kind: 'Literal', valueType: resType, value: na * nb, line: copy.line, col: copy.col };
          case '/':
            if (nb !== 0) {
              stats.foldedCount++;
              const q = bothInt ? Math.trunc(na / nb) : na / nb;
              return { kind: 'Literal', valueType: resType, value: q, line: copy.line, col: copy.col };
            }
            break;
          case '%':
            if (nb !== 0 && bothInt) {
              stats.foldedCount++;
              return { kind: 'Literal', valueType: 'int', value: na % nb, line: copy.line, col: copy.col };
            }
            break;
          case '<': stats.foldedCount++; return { kind: 'Literal', valueType: 'bool', value: na < nb, line: copy.line, col: copy.col };
          case '<=': stats.foldedCount++; return { kind: 'Literal', valueType: 'bool', value: na <= nb, line: copy.line, col: copy.col };
          case '>': stats.foldedCount++; return { kind: 'Literal', valueType: 'bool', value: na > nb, line: copy.line, col: copy.col };
          case '>=': stats.foldedCount++; return { kind: 'Literal', valueType: 'bool', value: na >= nb, line: copy.line, col: copy.col };
          case '==': stats.foldedCount++; return { kind: 'Literal', valueType: 'bool', value: na === nb, line: copy.line, col: copy.col };
          case '!=': stats.foldedCount++; return { kind: 'Literal', valueType: 'bool', value: na !== nb, line: copy.line, col: copy.col };
        }
      }
    }

    return copy;
  }

  function generateIR(ast) {
    const optStats = { foldedCount: 0 };
    const optimizedAst = optimizeConstants(ast, optStats);

    const instructions = [];
    const classDefs = {};
    let tempCounter = 0;
    let labelCounter = 0;
    let scopeCounter = 0;

    const scopeStack = [];
    const loopStack = [];
    let currentClassName = null;

    function newTemp() {
      return `t${tempCounter++}`;
    }

    function newLabel(prefix = 'L') {
      return `${prefix}_${labelCounter++}`;
    }

    function pushScope() {
      scopeStack.push({ id: scopeCounter++, vars: new Map() });
    }

    function popScope() {
      scopeStack.pop();
    }

    function declareSlot(name, varType, isArray = false, isClassType = false) {
      const scope = scopeStack[scopeStack.length - 1];
      const slot = scope.id === 0 ? `g::${name}` : `${name}#${scope.id}`;
      scope.vars.set(name, { slot, type: varType, isArray, isClassType });
      return slot;
    }

    function lookupSlot(name) {
      for (let i = scopeStack.length - 1; i >= 0; i--) {
        if (scopeStack[i].vars.has(name)) {
          return scopeStack[i].vars.get(name);
        }
      }
      return { slot: name, type: 'int', isArray: false, isClassType: false };
    }

    function emit(op, fields = {}) {
      instructions.push({ op, ...fields });
    }

    function defaultValueFor(type) {
      switch (type) {
        case 'string': return '';
        case 'char': return '\0';
        case 'bool': return false;
        case 'float':
        case 'double': return 0.0;
        default: return 0;
      }
    }

    pushScope(); // global scope id 0

    const classDecls = optimizedAst.declarations.filter((d) => d.kind === 'ClassDecl');
    const globalDecls = optimizedAst.declarations.filter((d) => d.kind === 'VarDeclList');
    const funcDecls = optimizedAst.declarations.filter((d) => d.kind === 'FunctionDecl' && !d.isPrototype);

    for (const cls of classDecls) {
      classDefs[cls.name] = {
        name: cls.name,
        baseClass: cls.baseClass,
        fields: cls.fields.map((f) => ({
          name: f.name,
          type: f.type,
          isArray: f.isArray,
          isClassType: Boolean(f.isClassType),
          defaultValue:
            f.initializer && f.initializer.kind === 'Literal'
              ? f.initializer.value
              : defaultValueFor(f.type)
        }))
      };
    }

    for (const g of globalDecls) {
      emitVarDeclList(g, true);
    }

    for (const cls of classDecls) {
      emitClassMethods(cls);
    }

    for (const fn of funcDecls) {
      emitFunction(fn);
    }

    function emitClassMethods(cls) {
      currentClassName = cls.name;

      for (const ctor of cls.constructors) {
        pushScope();
        const thisSlot = declareSlot('__this', cls.name, false, true);
        const paramSlots = [{ slot: thisSlot, name: '__this', type: cls.name, isArray: false, isClassType: true }];
        for (const p of ctor.params) {
          const slot = declareSlot(p.name, p.type, p.isArray, Boolean(p.isClassType));
          paramSlots.push({ slot, name: p.name, type: p.type, isArray: p.isArray, isClassType: Boolean(p.isClassType) });
        }
        emit('FUNC', { name: ctor.mangledName, returnType: 'void', params: paramSlots });

        // Initialize fields with non-literal defaults
        for (const f of cls.fields) {
          if (f.initializer && f.initializer.kind !== 'Literal' && f.initializer.kind !== 'ArrayInitializer') {
            const val = emitExpression(f.initializer);
            emit('SET_FIELD', { object: { kind: 'var', name: thisSlot, varType: cls.name }, field: f.name, value: val, varType: f.type });
          }
        }

        // Constructor initializer list
        for (const mi of ctor.memberInits) {
          if (mi.kind === 'BaseCtorInit') {
            if (mi.resolvedCtor) {
              const argVals = mi.args.map((a) => emitExpression(a));
              emit('PARAM', { value: { kind: 'var', name: thisSlot, varType: cls.name } });
              for (const av of argVals) emit('PARAM', { value: av });
              const discard = newTemp();
              emit('CALL', { target: discard, callee: mi.resolvedCtor, argCount: argVals.length + 1 });
            }
            continue;
          }
          const val = emitExpression(mi.value);
          emit('SET_FIELD', { object: { kind: 'var', name: thisSlot, varType: cls.name }, field: mi.field, value: val });
        }

        if (ctor.body) {
          for (const stmt of ctor.body.statements) {
            emitStatement(stmt);
          }
        }
        emit('RET', { value: null });
        emit('END_FUNC', { name: ctor.mangledName });
        popScope();
      }

      for (const m of cls.methods) {
        if (m.isPrototype) continue;
        pushScope();
        const thisSlot = declareSlot('__this', cls.name, false, true);
        const paramSlots = [{ slot: thisSlot, name: '__this', type: cls.name, isArray: false, isClassType: true }];
        for (const p of m.params) {
          const slot = declareSlot(p.name, p.type, p.isArray, Boolean(p.isClassType));
          paramSlots.push({ slot, name: p.name, type: p.type, isArray: p.isArray, isClassType: Boolean(p.isClassType) });
        }
        emit('FUNC', { name: m.mangledName, returnType: m.returnType, params: paramSlots });

        if (m.body) {
          for (const stmt of m.body.statements) {
            emitStatement(stmt);
          }
        }
        if (m.returnType === 'void') {
          emit('RET', { value: null });
        } else {
          emit('RET', { value: { kind: 'const', value: defaultValueFor(m.returnType), valueType: m.returnType } });
        }
        emit('END_FUNC', { name: m.mangledName });
        popScope();
      }

      currentClassName = null;
    }

    function emitFunction(fn) {
      pushScope();
      const paramSlots = fn.params.map((p) => {
        const slot = declareSlot(p.name, p.type, p.isArray, Boolean(p.isClassType));
        return { slot, name: p.name, type: p.type, isArray: p.isArray, isClassType: Boolean(p.isClassType) };
      });
      const fnName = fn.mangledName || fn.name;
      emit('FUNC', { name: fnName, returnType: fn.returnType, params: paramSlots });

      if (fn.body) {
        for (const stmt of fn.body.statements) {
          emitStatement(stmt);
        }
      }

      if (fn.returnType === 'void') {
        emit('RET', { value: null });
      } else {
        emit('RET', { value: { kind: 'const', value: fn.name === 'main' ? 0 : defaultValueFor(fn.returnType), valueType: fn.returnType } });
      }
      emit('END_FUNC', { name: fnName });
      popScope();
    }

    function emitVarDeclList(declList, isGlobal = false) {
      for (const d of declList.declarators) {
        const slot = declareSlot(d.name, d.type, d.isArray, Boolean(d.isClassType));
        if (d.isArray) {
          let sizeOperand = null;
          if (d.arraySize) {
            sizeOperand = emitExpression(d.arraySize);
          } else if (d.initializer && d.initializer.kind === 'ArrayInitializer') {
            sizeOperand = { kind: 'const', value: d.initializer.elements.length, valueType: 'int' };
          } else {
            sizeOperand = { kind: 'const', value: 0, valueType: 'int' };
          }
          const initVals =
            d.initializer && d.initializer.kind === 'ArrayInitializer'
              ? d.initializer.elements.map((el) => emitExpression(el))
              : [];
          emit('ALLOC_ARR', {
            target: slot,
            varType: d.type,
            isClassType: Boolean(d.isClassType),
            size: sizeOperand,
            elements: initVals,
            isGlobal
          });
        } else if (d.isClassType) {
          if (d.initializer) {
            const val = emitExpression(d.initializer);
            emit('DECL', { target: slot, varType: d.type, isClassType: true, value: val, isGlobal });
          } else {
            emit('NEW_OBJ', { target: slot, className: d.type, isGlobal });
            if (d.resolvedCtor) {
              const argVals = (d.ctorArgs || []).map((a) => emitExpression(a));
              emit('PARAM', { value: { kind: 'var', name: slot, varType: d.type } });
              for (const av of argVals) emit('PARAM', { value: av });
              const discardTmp = newTemp();
              emit('CALL', { target: discardTmp, callee: d.resolvedCtor, argCount: argVals.length + 1 });
            }
          }
        } else {
          const val = d.initializer
            ? emitExpression(d.initializer)
            : { kind: 'const', value: defaultValueFor(d.type), valueType: d.type };
          emit('DECL', { target: slot, varType: d.type, value: val, isGlobal });
        }
      }
    }

    function emitStatement(stmt) {
      if (!stmt) return;
      switch (stmt.kind) {
        case 'EmptyStmt':
          break;
        case 'Block':
          pushScope();
          for (const s of stmt.statements) emitStatement(s);
          popScope();
          break;
        case 'VarDeclList':
          emitVarDeclList(stmt, false);
          break;
        case 'ExprStmt':
          emitExpression(stmt.expression);
          break;
        case 'CoutStmt':
          for (const item of stmt.items) {
            if (item.kind === 'Endl') {
              emit('PRINT', { value: { kind: 'const', value: '\n', valueType: 'string' } });
            } else {
              const val = emitExpression(item);
              emit('PRINT', { value: val });
            }
          }
          break;
        case 'CinStmt':
          for (const t of stmt.targets) {
            if (t.kind === 'Identifier' && !t.isMemberField) {
              const info = lookupSlot(t.name);
              emit('READ', { target: info.slot, varType: info.type });
            } else if (t.kind === 'Identifier' && t.isMemberField) {
              const tmp = newTemp();
              emit('READ_TEMP', { target: tmp, varType: t.fieldType || 'int' });
              const thisInfo = lookupSlot('__this');
              emit('SET_FIELD', {
                object: { kind: 'var', name: thisInfo.slot, varType: currentClassName },
                field: t.name,
                value: { kind: 'temp', name: tmp, varType: t.fieldType || 'int' },
                varType: t.fieldType
              });
            } else if (t.kind === 'MemberAccess') {
              const obj = emitExpression(t.object);
              const tmp = newTemp();
              emit('READ_TEMP', { target: tmp, varType: t.resolvedType || 'int' });
              emit('SET_FIELD', {
                object: obj,
                field: t.member,
                value: { kind: 'temp', name: tmp, varType: t.resolvedType || 'int' },
                varType: t.resolvedType
              });
            } else if (t.kind === 'ArrayAccess') {
              const info = lookupSlot(t.name || t.target.name);
              const idx = emitExpression(t.index);
              emit('READ_ARR', { target: info.slot, index: idx, varType: info.type });
            }
          }
          break;
        case 'IfStmt': {
          const elseLabel = newLabel('ELSE');
          const endLabel = newLabel('ENDIF');
          const cond = emitExpression(stmt.condition);
          emit('JZ', { cond, label: stmt.alternate ? elseLabel : endLabel });
          emitStatement(stmt.consequent);
          if (stmt.alternate) {
            emit('JMP', { label: endLabel });
            emit('LABEL', { label: elseLabel });
            emitStatement(stmt.alternate);
          }
          emit('LABEL', { label: endLabel });
          break;
        }
        case 'WhileStmt': {
          const condLabel = newLabel('WHILE_COND');
          const endLabel = newLabel('WHILE_END');
          loopStack.push({ breakLabel: endLabel, continueLabel: condLabel });
          emit('LABEL', { label: condLabel });
          const cond = emitExpression(stmt.condition);
          emit('JZ', { cond, label: endLabel });
          emitStatement(stmt.body);
          emit('JMP', { label: condLabel });
          emit('LABEL', { label: endLabel });
          loopStack.pop();
          break;
        }
        case 'DoWhileStmt': {
          const bodyLabel = newLabel('DO_BODY');
          const condLabel = newLabel('DO_COND');
          const endLabel = newLabel('DO_END');
          loopStack.push({ breakLabel: endLabel, continueLabel: condLabel });
          emit('LABEL', { label: bodyLabel });
          emitStatement(stmt.body);
          emit('LABEL', { label: condLabel });
          const cond = emitExpression(stmt.condition);
          emit('JNZ', { cond, label: bodyLabel });
          emit('LABEL', { label: endLabel });
          loopStack.pop();
          break;
        }
        case 'ForStmt': {
          pushScope();
          if (stmt.init) emitStatement(stmt.init);
          const condLabel = newLabel('FOR_COND');
          const updateLabel = newLabel('FOR_UPD');
          const endLabel = newLabel('FOR_END');
          loopStack.push({ breakLabel: endLabel, continueLabel: updateLabel });

          emit('LABEL', { label: condLabel });
          if (stmt.condition) {
            const cond = emitExpression(stmt.condition);
            emit('JZ', { cond, label: endLabel });
          }
          emitStatement(stmt.body);
          emit('LABEL', { label: updateLabel });
          if (stmt.update) {
            emitExpression(stmt.update);
          }
          emit('JMP', { label: condLabel });
          emit('LABEL', { label: endLabel });

          loopStack.pop();
          popScope();
          break;
        }
        case 'BreakStmt':
          if (loopStack.length > 0) {
            emit('JMP', { label: loopStack[loopStack.length - 1].breakLabel });
          }
          break;
        case 'ContinueStmt':
          if (loopStack.length > 0) {
            emit('JMP', { label: loopStack[loopStack.length - 1].continueLabel });
          }
          break;
        case 'ReturnStmt':
          if (stmt.value) {
            const val = emitExpression(stmt.value);
            emit('RET', { value: val });
          } else {
            emit('RET', { value: null });
          }
          break;
      }
    }

    function emitExpression(expr) {
      if (!expr) return { kind: 'const', value: 0, valueType: 'int' };

      switch (expr.kind) {
        case 'Literal':
          return { kind: 'const', value: expr.value, valueType: expr.valueType };

        case 'ThisExpr': {
          const info = lookupSlot('__this');
          return { kind: 'var', name: info.slot, varType: info.type };
        }

        case 'Identifier': {
          if (expr.isMemberField) {
            const thisInfo = lookupSlot('__this');
            const tmp = newTemp();
            emit('GET_FIELD', {
              target: tmp,
              object: { kind: 'var', name: thisInfo.slot, varType: currentClassName },
              field: expr.name
            });
            return { kind: 'temp', name: tmp, varType: expr.fieldType || 'int' };
          }
          const info = lookupSlot(expr.name);
          return { kind: 'var', name: info.slot, varType: info.type };
        }

        case 'MemberAccess': {
          const obj = emitExpression(expr.object);
          const tmp = newTemp();
          emit('GET_FIELD', { target: tmp, object: obj, field: expr.member });
          return { kind: 'temp', name: tmp, varType: expr.resolvedType || 'int' };
        }

        case 'ConstructExpr': {
          const objTmp = newTemp();
          emit('NEW_OBJ', { target: objTmp, className: expr.className, isTemp: true });
          const objOperand = { kind: 'temp', name: objTmp, varType: expr.className };
          if (expr.resolvedCtor) {
            const argVals = expr.args.map((a) => emitExpression(a));
            emit('PARAM', { value: objOperand });
            for (const av of argVals) emit('PARAM', { value: av });
            const discard = newTemp();
            emit('CALL', { target: discard, callee: expr.resolvedCtor, argCount: argVals.length + 1 });
          }
          return objOperand;
        }

        case 'MethodCallExpr': {
          const obj = emitExpression(expr.object);
          const argVals = expr.args.map((a) => emitExpression(a));
          emit('PARAM', { value: obj });
          for (const v of argVals) {
            emit('PARAM', { value: v });
          }
          const tmp = newTemp();
          emit('CALL', {
            target: tmp,
            callee: expr.resolvedMethod,
            argCount: argVals.length + 1
          });
          return { kind: 'temp', name: tmp, varType: expr.resolvedReturnType || 'int' };
        }

        case 'ArrayAccess': {
          const targetName = expr.name || (expr.target && expr.target.name);
          const idx = emitExpression(expr.index);
          const tmp = newTemp();
          if (expr.target && expr.target.kind === 'MemberAccess') {
            const obj = emitExpression(expr.target.object);
            const arrTmp = newTemp();
            emit('GET_FIELD', { target: arrTmp, object: obj, field: expr.target.member });
            emit('LOAD_ARR_VAL', { target: tmp, arrayVal: { kind: 'temp', name: arrTmp }, index: idx });
            return { kind: 'temp', name: tmp, varType: expr.target.resolvedType || 'int' };
          }
          if (expr.target && expr.target.isMemberField) {
            const thisInfo = lookupSlot('__this');
            const arrTmp = newTemp();
            emit('GET_FIELD', {
              target: arrTmp,
              object: { kind: 'var', name: thisInfo.slot, varType: currentClassName },
              field: targetName
            });
            emit('LOAD_ARR_VAL', { target: tmp, arrayVal: { kind: 'temp', name: arrTmp }, index: idx });
            return { kind: 'temp', name: tmp, varType: 'int' };
          }
          const info = lookupSlot(targetName);
          emit('LOAD_ARR', { target: tmp, array: info.slot, index: idx, varType: info.type === 'string' ? 'char' : info.type });
          return { kind: 'temp', name: tmp, varType: info.type === 'string' ? 'char' : info.type };
        }

        case 'AssignExpr': {
          const rhs = emitExpression(expr.value);

          if (expr.target.kind === 'MemberAccess' || (expr.target.kind === 'Identifier' && expr.target.isMemberField)) {
            const isImplicit = expr.target.kind === 'Identifier';
            const obj = isImplicit
              ? { kind: 'var', name: lookupSlot('__this').slot, varType: currentClassName }
              : emitExpression(expr.target.object);
            const fldName = isImplicit ? expr.target.name : expr.target.member;
            const fldType = isImplicit ? expr.target.fieldType : expr.target.resolvedType;

            if (expr.operator === '=') {
              emit('SET_FIELD', { object: obj, field: fldName, value: rhs, varType: fldType });
              return rhs;
            }
            const cur = newTemp();
            emit('GET_FIELD', { target: cur, object: obj, field: fldName });
            const baseOp = expr.operator.slice(0, -1);
            const nextTmp = newTemp();
            emit('BINOP', {
              opSymbol: baseOp,
              target: nextTmp,
              left: { kind: 'temp', name: cur, varType: fldType || 'int' },
              right: rhs,
              isIntOp: fldType === 'int'
            });
            const nextVal = { kind: 'temp', name: nextTmp, varType: fldType || 'int' };
            emit('SET_FIELD', { object: obj, field: fldName, value: nextVal, varType: fldType });
            return nextVal;
          }

          if (expr.target.kind === 'ArrayAccess') {
            const targetName = expr.target.name || (expr.target.target && expr.target.target.name);
            const info = lookupSlot(targetName);
            const idx = emitExpression(expr.target.index);
            if (expr.operator === '=') {
              emit('STORE_ARR', { array: info.slot, index: idx, value: rhs, varType: info.type });
              return rhs;
            }
            const cur = newTemp();
            emit('LOAD_ARR', { target: cur, array: info.slot, index: idx, varType: info.type });
            const baseOp = expr.operator.slice(0, -1);
            const nextTmp = newTemp();
            emit('BINOP', {
              opSymbol: baseOp,
              target: nextTmp,
              left: { kind: 'temp', name: cur, varType: info.type },
              right: rhs,
              isIntOp: info.type === 'int'
            });
            const nextVal = { kind: 'temp', name: nextTmp, varType: info.type };
            emit('STORE_ARR', { array: info.slot, index: idx, value: nextVal, varType: info.type });
            return nextVal;
          }

          const info = lookupSlot(expr.target.name);
          if (expr.operator === '=') {
            emit('ASSIGN', { target: info.slot, value: rhs, varType: info.type, isClassType: info.isClassType });
            return { kind: 'var', name: info.slot, varType: info.type };
          }
          const baseOp = expr.operator.slice(0, -1);
          const tmp = newTemp();
          emit('BINOP', {
            opSymbol: baseOp,
            target: tmp,
            left: { kind: 'var', name: info.slot, varType: info.type },
            right: rhs,
            isIntOp: info.type === 'int'
          });
          emit('ASSIGN', { target: info.slot, value: { kind: 'temp', name: tmp, varType: info.type }, varType: info.type });
          return { kind: 'var', name: info.slot, varType: info.type };
        }

        case 'UpdateExpr': {
          const deltaOp = expr.operator === '++' ? '+' : '-';
          if (expr.operand.kind === 'MemberAccess' || (expr.operand.kind === 'Identifier' && expr.operand.isMemberField)) {
            const isImplicit = expr.operand.kind === 'Identifier';
            const obj = isImplicit
              ? { kind: 'var', name: lookupSlot('__this').slot, varType: currentClassName }
              : emitExpression(expr.operand.object);
            const fldName = isImplicit ? expr.operand.name : expr.operand.member;
            const fldType = isImplicit ? expr.operand.fieldType : expr.operand.resolvedType;
            const oldTmp = newTemp();
            emit('GET_FIELD', { target: oldTmp, object: obj, field: fldName });
            const newTmp = newTemp();
            emit('BINOP', {
              opSymbol: deltaOp,
              target: newTmp,
              left: { kind: 'temp', name: oldTmp, varType: fldType || 'int' },
              right: { kind: 'const', value: 1, valueType: 'int' },
              isIntOp: fldType === 'int'
            });
            emit('SET_FIELD', { object: obj, field: fldName, value: { kind: 'temp', name: newTmp, varType: fldType }, varType: fldType });
            return { kind: 'temp', name: expr.prefix ? newTmp : oldTmp, varType: fldType || 'int' };
          }

          if (expr.operand.kind === 'ArrayAccess') {
            const targetName = expr.operand.name || (expr.operand.target && expr.operand.target.name);
            const info = lookupSlot(targetName);
            const idx = emitExpression(expr.operand.index);
            const oldTmp = newTemp();
            emit('LOAD_ARR', { target: oldTmp, array: info.slot, index: idx, varType: info.type });
            const newTmp = newTemp();
            emit('BINOP', {
              opSymbol: deltaOp,
              target: newTmp,
              left: { kind: 'temp', name: oldTmp, varType: info.type },
              right: { kind: 'const', value: 1, valueType: 'int' },
              isIntOp: info.type === 'int'
            });
            emit('STORE_ARR', { array: info.slot, index: idx, value: { kind: 'temp', name: newTmp, varType: info.type }, varType: info.type });
            return { kind: 'temp', name: expr.prefix ? newTmp : oldTmp, varType: info.type };
          }

          const info = lookupSlot(expr.operand.name);
          const oldTmp = newTemp();
          if (!expr.prefix) {
            emit('MOV', { target: oldTmp, value: { kind: 'var', name: info.slot, varType: info.type } });
          }
          const newTmp = newTemp();
          emit('BINOP', {
            opSymbol: deltaOp,
            target: newTmp,
            left: { kind: 'var', name: info.slot, varType: info.type },
            right: { kind: 'const', value: 1, valueType: 'int' },
            isIntOp: info.type === 'int'
          });
          emit('ASSIGN', { target: info.slot, value: { kind: 'temp', name: newTmp, varType: info.type }, varType: info.type });
          if (expr.prefix) {
            return { kind: 'var', name: info.slot, varType: info.type };
          }
          return { kind: 'temp', name: oldTmp, varType: info.type };
        }

        case 'UnaryExpr': {
          const inner = emitExpression(expr.operand);
          const tmp = newTemp();
          emit('UNOP', { opSymbol: expr.operator, target: tmp, operand: inner });
          return { kind: 'temp', name: tmp, varType: expr.operator === '!' ? 'bool' : inner.varType };
        }

        case 'BinaryExpr': {
          if (expr.operator === '&&') {
            const tmp = newTemp();
            const falseLabel = newLabel('AND_FALSE');
            const endLabel = newLabel('AND_END');
            const left = emitExpression(expr.left);
            emit('JZ', { cond: left, label: falseLabel });
            const right = emitExpression(expr.right);
            emit('JZ', { cond: right, label: falseLabel });
            emit('MOV', { target: tmp, value: { kind: 'const', value: true, valueType: 'bool' } });
            emit('JMP', { label: endLabel });
            emit('LABEL', { label: falseLabel });
            emit('MOV', { target: tmp, value: { kind: 'const', value: false, valueType: 'bool' } });
            emit('LABEL', { label: endLabel });
            return { kind: 'temp', name: tmp, varType: 'bool' };
          }

          if (expr.operator === '||') {
            const tmp = newTemp();
            const trueLabel = newLabel('OR_TRUE');
            const endLabel = newLabel('OR_END');
            const left = emitExpression(expr.left);
            emit('JNZ', { cond: left, label: trueLabel });
            const right = emitExpression(expr.right);
            emit('JNZ', { cond: right, label: trueLabel });
            emit('MOV', { target: tmp, value: { kind: 'const', value: false, valueType: 'bool' } });
            emit('JMP', { label: endLabel });
            emit('LABEL', { label: trueLabel });
            emit('MOV', { target: tmp, value: { kind: 'const', value: true, valueType: 'bool' } });
            emit('LABEL', { label: endLabel });
            return { kind: 'temp', name: tmp, varType: 'bool' };
          }

          const left = emitExpression(expr.left);
          const right = emitExpression(expr.right);
          const tmp = newTemp();
          const isIntOp = left.varType === 'int' && right.varType === 'int';
          let resType = isIntOp ? 'int' : 'double';
          if (['==', '!=', '<', '<=', '>', '>='].includes(expr.operator)) {
            resType = 'bool';
          } else if (expr.operator === '+' && (left.varType === 'string' || right.varType === 'string')) {
            resType = 'string';
          } else if (left.varType === 'double' || right.varType === 'double' || left.varType === 'float' || right.varType === 'float') {
            resType = 'double';
          }

          emit('BINOP', {
            opSymbol: expr.operator,
            target: tmp,
            left,
            right,
            isIntOp
          });
          return { kind: 'temp', name: tmp, varType: resType };
        }

        case 'CallExpr': {
          if (expr.isMemberMethod) {
            const thisInfo = lookupSlot('__this');
            const argVals = expr.args.map((a) => emitExpression(a));
            emit('PARAM', { value: { kind: 'var', name: thisInfo.slot, varType: currentClassName } });
            for (const v of argVals) emit('PARAM', { value: v });
            const tmp = newTemp();
            emit('CALL', { target: tmp, callee: expr.resolvedMethod, argCount: argVals.length + 1 });
            return { kind: 'temp', name: tmp, varType: expr.resolvedReturnType || 'int' };
          }

          const argVals = expr.args.map((a) => emitExpression(a));
          for (const v of argVals) {
            emit('PARAM', { value: v });
          }
          const tmp = newTemp();
          emit('CALL', {
            target: tmp,
            callee: expr.resolvedFunction || expr.callee,
            argCount: argVals.length
          });
          return { kind: 'temp', name: tmp, varType: expr.resolvedReturnType || 'int' };
        }
      }

      return { kind: 'const', value: 0, valueType: 'int' };
    }

    function formatOperand(op) {
      if (!op) return 'null';
      if (op.kind === 'const') {
        if (op.valueType === 'string') return JSON.stringify(op.value);
        if (op.valueType === 'char') return `'${op.value === '\n' ? '\\n' : op.value}'`;
        return String(op.value);
      }
      return op.name;
    }

    function formatIR(list) {
      return list.map((ins, idx) => {
        const lineNo = String(idx).padStart(3, '0');
        switch (ins.op) {
          case 'FUNC':
            return `${lineNo}: FUNC ${ins.name}(${ins.params.map((p) => p.slot).join(', ')}) -> ${ins.returnType}`;
          case 'END_FUNC':
            return `${lineNo}: END_FUNC ${ins.name}`;
          case 'LABEL':
            return `${lineNo}: ${ins.label}:`;
          case 'DECL':
            return `${lineNo}:   DECL ${ins.target} : ${ins.varType} = ${formatOperand(ins.value)}`;
          case 'NEW_OBJ':
            return `${lineNo}:   ${ins.target} = NEW ${ins.className}`;
          case 'GET_FIELD':
            return `${lineNo}:   ${ins.target} = ${formatOperand(ins.object)}.${ins.field}`;
          case 'SET_FIELD':
            return `${lineNo}:   ${formatOperand(ins.object)}.${ins.field} = ${formatOperand(ins.value)}`;
          case 'ALLOC_ARR':
            return `${lineNo}:   ALLOC_ARR ${ins.target}[${formatOperand(ins.size)}] : ${ins.varType} = [${ins.elements.map(formatOperand).join(', ')}]`;
          case 'ASSIGN':
            return `${lineNo}:   ${ins.target} = ${formatOperand(ins.value)}`;
          case 'MOV':
            return `${lineNo}:   ${ins.target} = ${formatOperand(ins.value)}`;
          case 'BINOP':
            return `${lineNo}:   ${ins.target} = ${formatOperand(ins.left)} ${ins.opSymbol} ${formatOperand(ins.right)}`;
          case 'UNOP':
            return `${lineNo}:   ${ins.target} = ${ins.opSymbol}${formatOperand(ins.operand)}`;
          case 'LOAD_ARR':
            return `${lineNo}:   ${ins.target} = ${ins.array}[${formatOperand(ins.index)}]`;
          case 'LOAD_ARR_VAL':
            return `${lineNo}:   ${ins.target} = ${formatOperand(ins.arrayVal)}[${formatOperand(ins.index)}]`;
          case 'STORE_ARR':
            return `${lineNo}:   ${ins.array}[${formatOperand(ins.index)}] = ${formatOperand(ins.value)}`;
          case 'PARAM':
            return `${lineNo}:   PARAM ${formatOperand(ins.value)}`;
          case 'CALL':
            return `${lineNo}:   ${ins.target} = CALL ${ins.callee}, ${ins.argCount}`;
          case 'RET':
            return `${lineNo}:   RET ${ins.value ? formatOperand(ins.value) : 'void'}`;
          case 'JZ':
            return `${lineNo}:   JZ ${formatOperand(ins.cond)}, ${ins.label}`;
          case 'JNZ':
            return `${lineNo}:   JNZ ${formatOperand(ins.cond)}, ${ins.label}`;
          case 'JMP':
            return `${lineNo}:   JMP ${ins.label}`;
          case 'PRINT':
            return `${lineNo}:   PRINT ${formatOperand(ins.value)}`;
          case 'READ':
            return `${lineNo}:   READ ${ins.target} (${ins.varType})`;
          case 'READ_TEMP':
            return `${lineNo}:   READ ${ins.target} (${ins.varType})`;
          case 'READ_ARR':
            return `${lineNo}:   READ ${ins.target}[${formatOperand(ins.index)}] (${ins.varType})`;
          default:
            return `${lineNo}:   ${ins.op}`;
        }
      });
    }

    return {
      instructions,
      classDefs,
      formatted: formatIR(instructions),
      optimizations: optStats
    };
  }

  return { generateIR, optimizeConstants };
});
