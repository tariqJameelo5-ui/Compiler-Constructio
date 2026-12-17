(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.TariqParser = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const TYPE_KEYWORDS = new Set(['int', 'float', 'double', 'char', 'bool', 'string', 'void']);

  function parse(tokens) {
    let pos = 0;
    const errors = [];
    const knownClasses = new Set();

    function peek(offset = 0) {
      const idx = pos + offset;
      return idx < tokens.length ? tokens[idx] : tokens[tokens.length - 1];
    }

    function isAtEnd() {
      return peek().type === 'EOF';
    }

    function advance() {
      const tok = peek();
      if (!isAtEnd()) pos++;
      return tok;
    }

    function check(type, value = null) {
      const tok = peek();
      if (tok.type !== type) return false;
      if (value !== null && tok.value !== value) return false;
      return true;
    }

    function match(type, value = null) {
      if (check(type, value)) {
        return advance();
      }
      return null;
    }

    function errorAt(tok, message) {
      errors.push({
        phase: 'Parser',
        message,
        line: tok.line,
        col: tok.col
      });
    }

    function expect(type, value, message) {
      if (check(type, value)) {
        return advance();
      }
      const tok = peek();
      errorAt(tok, message || `Expected '${value || type}', got '${tok.value || tok.type}'`);
      return null;
    }

    function synchronize() {
      while (!isAtEnd()) {
        if (peek().type === 'SEMICOLON') {
          advance();
          return;
        }
        if (peek().type === 'RBRACE') {
          return;
        }
        if (
          check('KEYWORD', 'if') ||
          check('KEYWORD', 'while') ||
          check('KEYWORD', 'for') ||
          check('KEYWORD', 'do') ||
          check('KEYWORD', 'return') ||
          check('KEYWORD', 'class') ||
          check('KEYWORD', 'struct') ||
          isTypeStart()
        ) {
          return;
        }
        advance();
      }
    }

    function consumeStdPrefixIfPresent() {
      if (
        check('KEYWORD', 'std') &&
        peek(1).type === 'SCOPE_RES'
      ) {
        advance(); // std
        advance(); // ::
        return true;
      }
      return false;
    }

    function isTypeStart() {
      let offset = 0;
      if (peek(offset).type === 'KEYWORD' && peek(offset).value === 'const') {
        offset++;
      }
      if (
        peek(offset).type === 'KEYWORD' &&
        peek(offset).value === 'std' &&
        peek(offset + 1).type === 'SCOPE_RES'
      ) {
        offset += 2;
      }
      const t = peek(offset);
      if (t.type === 'KEYWORD' && TYPE_KEYWORDS.has(t.value)) return true;
      if (t.type === 'IDENT' && knownClasses.has(t.value)) {
        // Distinguish `ClassName varName` or `ClassName fnName(` from constructor expr `ClassName(args)`
        const next = peek(offset + 1);
        if (next.type === 'IDENT') return true;
      }
      return false;
    }

    function parseTypeSpecifier() {
      let isConst = false;
      if (match('KEYWORD', 'const')) {
        isConst = true;
      }
      consumeStdPrefixIfPresent();
      const tok = peek();
      if (tok.type === 'KEYWORD' && TYPE_KEYWORDS.has(tok.value)) {
        advance();
        return { baseType: tok.value, isConst, isClassType: false, line: tok.line, col: tok.col };
      }
      if (tok.type === 'IDENT' && knownClasses.has(tok.value)) {
        advance();
        return { baseType: tok.value, isConst, isClassType: true, line: tok.line, col: tok.col };
      }
      errorAt(tok, `Expected type name, got '${tok.value || tok.type}'`);
      return { baseType: 'int', isConst, isClassType: false, line: tok.line, col: tok.col };
    }

    function parseProgram() {
      const includes = [];
      const usings = [];
      const declarations = [];

      while (!isAtEnd()) {
        if (check('PREPROCESSOR')) {
          const tok = advance();
          includes.push({ directive: tok.value, line: tok.line, col: tok.col });
          continue;
        }

        if (check('KEYWORD', 'using')) {
          const start = advance();
          expect('KEYWORD', 'namespace', "Expected 'namespace' after 'using'");
          const nsTok = peek();
          if (check('KEYWORD', 'std') || check('IDENT')) {
            advance();
          } else {
            errorAt(nsTok, "Expected namespace name after 'using namespace'");
          }
          expect('SEMICOLON', ';', "Expected ';' after using directive");
          usings.push({ namespace: nsTok.value, line: start.line, col: start.col });
          continue;
        }

        if (check('KEYWORD', 'class') || check('KEYWORD', 'struct')) {
          const cls = parseClassDecl();
          if (cls) declarations.push(cls);
          continue;
        }

        if (isTypeStart()) {
          const decl = parseTopLevelDecl();
          if (decl) declarations.push(decl);
          continue;
        }

        const bad = peek();
        errorAt(bad, `Unexpected top-level token '${bad.value || bad.type}'`);
        advance();
        synchronize();
      }

      return {
        kind: 'Program',
        includes,
        usings,
        declarations
      };
    }

    function parseClassDecl() {
      const kwTok = advance(); // class or struct
      const isStruct = kwTok.value === 'struct';
      const nameTok = expect('IDENT', null, `Expected name after '${kwTok.value}'`);
      if (!nameTok) {
        synchronize();
        return null;
      }

      const className = nameTok.value;
      knownClasses.add(className);

      let baseClass = null;
      let baseAccess = isStruct ? 'public' : 'private';
      if (match('COLON')) {
        if (check('KEYWORD', 'public') || check('KEYWORD', 'private') || check('KEYWORD', 'protected')) {
          baseAccess = advance().value;
        }
        const baseTok = expect('IDENT', null, 'Expected base class name after :');
        if (baseTok) baseClass = baseTok.value;
      }

      expect('LBRACE', '{', `Expected '{' after ${kwTok.value} '${className}'`);

      let currentAccess = isStruct ? 'public' : 'private';
      const fields = [];
      const constructors = [];
      const methods = [];

      while (!isAtEnd() && !check('RBRACE')) {
        if (
          (check('KEYWORD', 'public') || check('KEYWORD', 'private') || check('KEYWORD', 'protected')) &&
          peek(1).type === 'COLON'
        ) {
          currentAccess = advance().value;
          advance(); // :
          continue;
        }

        // Constructor: ClassName(...)
        if (check('IDENT', className) && peek(1).type === 'LPAREN') {
          const ctorStart = advance();
          const params = parseParamList();
          const memberInits = [];
          if (match('COLON')) {
            do {
              const fldTok = expect('IDENT', null, 'Expected member field or base class name in constructor initializer list');
              expect('LPAREN', '(', "Expected '(' in member initializer");
              const initArgs = [];
              if (!check('RPAREN')) {
                do {
                  initArgs.push(parseExpression());
                } while (match('COMMA'));
              }
              expect('RPAREN', ')', "Expected ')' after member initializer");
              if (fldTok) {
                if (baseClass && fldTok.value === baseClass) {
                  memberInits.push({ kind: 'BaseCtorInit', baseClass, args: initArgs, line: fldTok.line, col: fldTok.col });
                } else {
                  memberInits.push({ kind: 'FieldInit', field: fldTok.value, value: initArgs[0], line: fldTok.line, col: fldTok.col });
                }
              }
            } while (match('COMMA'));
          }
          const body = parseBlock();
          constructors.push({
            kind: 'ConstructorDecl',
            access: currentAccess,
            params,
            memberInits,
            body,
            line: ctorStart.line,
            col: ctorStart.col
          });
          continue;
        }

        const isVirtual = Boolean(match('KEYWORD', 'virtual'));

        if (isTypeStart()) {
          const typeInfo = parseTypeSpecifier();
          const memberTok = expect('IDENT', null, 'Expected member name');
          if (!memberTok) {
            synchronize();
            continue;
          }

          if (match('LPAREN')) {
            const params = parseParamListContent();
            expect('RPAREN', ')', "Expected ')' after method parameters");
            match('KEYWORD', 'const');
            const isOverride = Boolean(match('KEYWORD', 'override'));
            if (match('SEMICOLON')) {
              methods.push({
                kind: 'MethodDecl',
                access: currentAccess,
                isVirtual,
                isOverride,
                returnType: typeInfo.baseType,
                name: memberTok.value,
                params,
                body: null,
                isPrototype: true,
                line: memberTok.line,
                col: memberTok.col
              });
            } else {
              const body = parseBlock();
              methods.push({
                kind: 'MethodDecl',
                access: currentAccess,
                isVirtual,
                isOverride,
                returnType: typeInfo.baseType,
                name: memberTok.value,
                params,
                body,
                isPrototype: false,
                line: memberTok.line,
                col: memberTok.col
              });
            }
          } else {
            const fieldDecl = finishVarDecl(typeInfo, memberTok);
            for (const d of fieldDecl.declarators) {
              fields.push({
                kind: 'FieldDecl',
                access: currentAccess,
                ...d
              });
            }
          }
          continue;
        }

        const bad = peek();
        errorAt(bad, `Unexpected token '${bad.value || bad.type}' inside ${kwTok.value} '${className}'`);
        advance();
        synchronize();
      }

      expect('RBRACE', '}', `Expected '}' to close ${kwTok.value} '${className}'`);
      expect('SEMICOLON', ';', `Expected ';' after ${kwTok.value} '${className}' definition`);

      return {
        kind: 'ClassDecl',
        classKind: kwTok.value,
        name: className,
        baseClass,
        baseAccess,
        fields,
        constructors,
        methods,
        line: nameTok.line,
        col: nameTok.col
      };
    }

    function parseParamList() {
      expect('LPAREN', '(', "Expected '('");
      const params = parseParamListContent();
      expect('RPAREN', ')', "Expected ')'");
      return params;
    }

    function parseParamListContent() {
      const params = [];
      if (!check('RPAREN')) {
        do {
          if (check('KEYWORD', 'void') && peek(1).type === 'RPAREN') {
            advance();
            break;
          }
          const pType = parseTypeSpecifier();
          let pName = `_arg${params.length}`;
          if (check('IDENT')) {
            pName = advance().value;
          }
          let isArray = false;
          if (match('LBRACKET')) {
            isArray = true;
            if (!check('RBRACKET')) {
              parseExpression();
            }
            expect('RBRACKET', ']', "Expected ']' in array parameter");
          }
          params.push({
            kind: 'Param',
            type: pType.baseType,
            isConst: pType.isConst,
            isClassType: pType.isClassType,
            isArray,
            name: pName,
            line: pType.line,
            col: pType.col
          });
        } while (match('COMMA'));
      }
      return params;
    }

    function parseTopLevelDecl() {
      const typeInfo = parseTypeSpecifier();
      const nameTok = expect('IDENT', null, 'Expected identifier after type');
      if (!nameTok) {
        synchronize();
        return null;
      }

      // Function declaration or definition
      if (match('LPAREN')) {
        const params = parseParamListContent();
        expect('RPAREN', ')', "Expected ')' after function parameters");

        if (match('SEMICOLON')) {
          return {
            kind: 'FunctionDecl',
            returnType: typeInfo.baseType,
            name: nameTok.value,
            params,
            body: null,
            isPrototype: true,
            line: nameTok.line,
            col: nameTok.col
          };
        }

        const body = parseBlock();
        return {
          kind: 'FunctionDecl',
          returnType: typeInfo.baseType,
          name: nameTok.value,
          params,
          body,
          isPrototype: false,
          line: nameTok.line,
          col: nameTok.col
        };
      }

      return finishVarDecl(typeInfo, nameTok);
    }

    function finishVarDecl(typeInfo, firstNameTok) {
      const items = [];
      let currentNameTok = firstNameTok;

      while (true) {
        let isArray = false;
        let arraySize = null;
        let ctorArgs = null;

        if (match('LBRACKET')) {
          isArray = true;
          if (!check('RBRACKET')) {
            arraySize = parseExpression();
          }
          expect('RBRACKET', ']', "Expected ']' after array size");
        } else if (typeInfo.isClassType && match('LPAREN')) {
          // Direct constructor initialization: ClassName obj(arg1, arg2);
          ctorArgs = [];
          if (!check('RPAREN')) {
            do {
              ctorArgs.push(parseExpression());
            } while (match('COMMA'));
          }
          expect('RPAREN', ')', "Expected ')' after constructor arguments");
        }

        let initializer = null;
        if (match('ASSIGN')) {
          if (isArray && check('LBRACE')) {
            initializer = parseArrayInitializer();
          } else {
            initializer = parseExpression();
          }
        }

        items.push({
          kind: 'VarDeclarator',
          name: currentNameTok.value,
          type: typeInfo.baseType,
          isConst: typeInfo.isConst,
          isClassType: typeInfo.isClassType,
          isArray,
          arraySize,
          ctorArgs,
          initializer,
          line: currentNameTok.line,
          col: currentNameTok.col
        });

        if (match('COMMA')) {
          currentNameTok = expect('IDENT', null, "Expected variable name after ','");
          if (!currentNameTok) break;
        } else {
          break;
        }
      }

      expect('SEMICOLON', ';', "Expected ';' after variable declaration");
      return {
        kind: 'VarDeclList',
        type: typeInfo.baseType,
        isConst: typeInfo.isConst,
        isClassType: typeInfo.isClassType,
        declarators: items,
        line: typeInfo.line,
        col: typeInfo.col
      };
    }

    function parseArrayInitializer() {
      const start = expect('LBRACE', '{', "Expected '{' for array initializer");
      const elements = [];
      if (!check('RBRACE')) {
        do {
          elements.push(parseExpression());
        } while (match('COMMA'));
      }
      expect('RBRACE', '}', "Expected '}' to close array initializer");
      return {
        kind: 'ArrayInitializer',
        elements,
        line: start ? start.line : 0,
        col: start ? start.col : 0
      };
    }

    function parseBlock() {
      const lbrace = expect('LBRACE', '{', "Expected '{' to start block");
      const statements = [];
      while (!isAtEnd() && !check('RBRACE')) {
        const stmt = parseStatement();
        if (stmt) statements.push(stmt);
      }
      expect('RBRACE', '}', "Expected '}' to close block");
      return {
        kind: 'Block',
        statements,
        line: lbrace ? lbrace.line : peek().line,
        col: lbrace ? lbrace.col : peek().col
      };
    }

    function parseStatement() {
      if (check('LBRACE')) {
        return parseBlock();
      }
      if (match('SEMICOLON')) {
        return { kind: 'EmptyStmt', line: peek().line, col: peek().col };
      }
      if (isTypeStart()) {
        const typeInfo = parseTypeSpecifier();
        const nameTok = expect('IDENT', null, 'Expected variable name');
        if (!nameTok) {
          synchronize();
          return null;
        }
        return finishVarDecl(typeInfo, nameTok);
      }
      if (check('KEYWORD', 'if')) {
        return parseIfStatement();
      }
      if (check('KEYWORD', 'while')) {
        return parseWhileStatement();
      }
      if (check('KEYWORD', 'for')) {
        return parseForStatement();
      }
      if (check('KEYWORD', 'do')) {
        return parseDoWhileStatement();
      }
      if (check('KEYWORD', 'return')) {
        return parseReturnStatement();
      }
      if (check('KEYWORD', 'break')) {
        const tok = advance();
        expect('SEMICOLON', ';', "Expected ';' after 'break'");
        return { kind: 'BreakStmt', line: tok.line, col: tok.col };
      }
      if (check('KEYWORD', 'continue')) {
        const tok = advance();
        expect('SEMICOLON', ';', "Expected ';' after 'continue'");
        return { kind: 'ContinueStmt', line: tok.line, col: tok.col };
      }

      if (isCoutStart()) {
        return parseCoutStatement();
      }
      if (isCinStart()) {
        return parseCinStatement();
      }

      const expr = parseExpression();
      expect('SEMICOLON', ';', "Expected ';' after expression");
      return {
        kind: 'ExprStmt',
        expression: expr,
        line: expr.line,
        col: expr.col
      };
    }

    function isCoutStart() {
      if (check('KEYWORD', 'cout')) return true;
      return (
        check('KEYWORD', 'std') &&
        peek(1).type === 'SCOPE_RES' &&
        peek(2).type === 'KEYWORD' &&
        peek(2).value === 'cout'
      );
    }

    function isCinStart() {
      if (check('KEYWORD', 'cin')) return true;
      return (
        check('KEYWORD', 'std') &&
        peek(1).type === 'SCOPE_RES' &&
        peek(2).type === 'KEYWORD' &&
        peek(2).value === 'cin'
      );
    }

    function isEndlStart() {
      if (check('KEYWORD', 'endl')) return true;
      return (
        check('KEYWORD', 'std') &&
        peek(1).type === 'SCOPE_RES' &&
        peek(2).type === 'KEYWORD' &&
        peek(2).value === 'endl'
      );
    }

    function parseCoutStatement() {
      consumeStdPrefixIfPresent();
      const tok = expect('KEYWORD', 'cout', "Expected 'cout'");
      const items = [];
      while (match('SHIFT_LEFT')) {
        if (isEndlStart()) {
          consumeStdPrefixIfPresent();
          const eTok = advance();
          items.push({ kind: 'Endl', line: eTok.line, col: eTok.col });
        } else {
          items.push(parseExpression());
        }
      }
      if (items.length === 0) {
        errorAt(peek(), "Expected '<<' after 'cout'");
      }
      expect('SEMICOLON', ';', "Expected ';' after cout statement");
      return {
        kind: 'CoutStmt',
        items,
        line: tok.line,
        col: tok.col
      };
    }

    function parseCinStatement() {
      consumeStdPrefixIfPresent();
      const tok = expect('KEYWORD', 'cin', "Expected 'cin'");
      const targets = [];
      while (match('SHIFT_RIGHT')) {
        const target = parsePostfix();
        if (target.kind !== 'Identifier' && target.kind !== 'ArrayAccess' && target.kind !== 'MemberAccess') {
          errorAt(target, "Expected assignable variable or member after '>>'");
        }
        targets.push(target);
      }
      if (targets.length === 0) {
        errorAt(peek(), "Expected '>>' after 'cin'");
      }
      expect('SEMICOLON', ';', "Expected ';' after cin statement");
      return {
        kind: 'CinStmt',
        targets,
        line: tok.line,
        col: tok.col
      };
    }

    function parseIfStatement() {
      const tok = advance();
      expect('LPAREN', '(', "Expected '(' after 'if'");
      const condition = parseExpression();
      expect('RPAREN', ')', "Expected ')' after if condition");
      const consequent = parseStatement();
      let alternate = null;
      if (match('KEYWORD', 'else')) {
        alternate = parseStatement();
      }
      return {
        kind: 'IfStmt',
        condition,
        consequent,
        alternate,
        line: tok.line,
        col: tok.col
      };
    }

    function parseWhileStatement() {
      const tok = advance();
      expect('LPAREN', '(', "Expected '(' after 'while'");
      const condition = parseExpression();
      expect('RPAREN', ')', "Expected ')' after while condition");
      const body = parseStatement();
      return {
        kind: 'WhileStmt',
        condition,
        body,
        line: tok.line,
        col: tok.col
      };
    }

    function parseDoWhileStatement() {
      const tok = advance();
      const body = parseStatement();
      expect('KEYWORD', 'while', "Expected 'while' after 'do' body");
      expect('LPAREN', '(', "Expected '(' after 'while'");
      const condition = parseExpression();
      expect('RPAREN', ')', "Expected ')' after do-while condition");
      expect('SEMICOLON', ';', "Expected ';' after do-while statement");
      return {
        kind: 'DoWhileStmt',
        body,
        condition,
        line: tok.line,
        col: tok.col
      };
    }

    function parseForStatement() {
      const tok = advance();
      expect('LPAREN', '(', "Expected '(' after 'for'");

      let init = null;
      if (match('SEMICOLON')) {
        init = null;
      } else if (isTypeStart()) {
        const typeInfo = parseTypeSpecifier();
        const nameTok = expect('IDENT', null, 'Expected variable name in for-loop init');
        if (nameTok) {
          init = finishVarDecl(typeInfo, nameTok);
        } else {
          synchronize();
        }
      } else {
        const expr = parseExpression();
        expect('SEMICOLON', ';', "Expected ';' after for-loop initializer");
        init = { kind: 'ExprStmt', expression: expr, line: expr.line, col: expr.col };
      }

      let condition = null;
      if (!check('SEMICOLON')) {
        condition = parseExpression();
      }
      expect('SEMICOLON', ';', "Expected ';' after for-loop condition");

      let update = null;
      if (!check('RPAREN')) {
        update = parseExpression();
      }
      expect('RPAREN', ')', "Expected ')' after for-loop clauses");

      const body = parseStatement();
      return {
        kind: 'ForStmt',
        init,
        condition,
        update,
        body,
        line: tok.line,
        col: tok.col
      };
    }

    function parseReturnStatement() {
      const tok = advance();
      let value = null;
      if (!check('SEMICOLON')) {
        value = parseExpression();
      }
      expect('SEMICOLON', ';', "Expected ';' after return statement");
      return {
        kind: 'ReturnStmt',
        value,
        line: tok.line,
        col: tok.col
      };
    }

    function parseExpression() {
      return parseAssignment();
    }

    const ASSIGN_OPS = new Set([
      'ASSIGN', 'PLUS_ASSIGN', 'MINUS_ASSIGN', 'MUL_ASSIGN', 'DIV_ASSIGN', 'MOD_ASSIGN'
    ]);

    function parseAssignment() {
      const left = parseLogicalOr();
      if (ASSIGN_OPS.has(peek().type)) {
        const opTok = advance();
        const right = parseAssignment();
        if (left.kind !== 'Identifier' && left.kind !== 'ArrayAccess' && left.kind !== 'MemberAccess') {
          errorAt(opTok, 'Invalid assignment target');
        }
        return {
          kind: 'AssignExpr',
          operator: opTok.value,
          target: left,
          value: right,
          line: opTok.line,
          col: opTok.col
        };
      }
      return left;
    }

    function parseLogicalOr() {
      let left = parseLogicalAnd();
      while (match('OR')) {
        const opTok = tokens[pos - 1];
        const right = parseLogicalAnd();
        left = { kind: 'BinaryExpr', operator: '||', left, right, line: opTok.line, col: opTok.col };
      }
      return left;
    }

    function parseLogicalAnd() {
      let left = parseEquality();
      while (match('AND')) {
        const opTok = tokens[pos - 1];
        const right = parseEquality();
        left = { kind: 'BinaryExpr', operator: '&&', left, right, line: opTok.line, col: opTok.col };
      }
      return left;
    }

    function parseEquality() {
      let left = parseRelational();
      while (check('EQ') || check('NEQ')) {
        const opTok = advance();
        const right = parseRelational();
        left = { kind: 'BinaryExpr', operator: opTok.value, left, right, line: opTok.line, col: opTok.col };
      }
      return left;
    }

    function parseRelational() {
      let left = parseAdditive();
      while (check('LT') || check('LTE') || check('GT') || check('GTE')) {
        const opTok = advance();
        const right = parseAdditive();
        left = { kind: 'BinaryExpr', operator: opTok.value, left, right, line: opTok.line, col: opTok.col };
      }
      return left;
    }

    function parseAdditive() {
      let left = parseMultiplicative();
      while (check('PLUS') || check('MINUS')) {
        const opTok = advance();
        const right = parseMultiplicative();
        left = { kind: 'BinaryExpr', operator: opTok.value, left, right, line: opTok.line, col: opTok.col };
      }
      return left;
    }

    function parseMultiplicative() {
      let left = parseUnary();
      while (check('STAR') || check('SLASH') || check('PERCENT')) {
        const opTok = advance();
        const right = parseUnary();
        left = { kind: 'BinaryExpr', operator: opTok.value, left, right, line: opTok.line, col: opTok.col };
      }
      return left;
    }

    function parseUnary() {
      if (check('NOT') || check('MINUS') || check('PLUS')) {
        const opTok = advance();
        const operand = parseUnary();
        return {
          kind: 'UnaryExpr',
          operator: opTok.value,
          operand,
          prefix: true,
          line: opTok.line,
          col: opTok.col
        };
      }
      if (check('INC') || check('DEC')) {
        const opTok = advance();
        const operand = parseUnary();
        return {
          kind: 'UpdateExpr',
          operator: opTok.value,
          operand,
          prefix: true,
          line: opTok.line,
          col: opTok.col
        };
      }
      return parsePostfix();
    }

    function parsePostfix() {
      let expr = parsePrimary();
      while (true) {
        if (match('LPAREN')) {
          const args = [];
          if (!check('RPAREN')) {
            do {
              args.push(parseExpression());
            } while (match('COMMA'));
          }
          expect('RPAREN', ')', "Expected ')' after arguments");
          if (expr.kind === 'Identifier' && knownClasses.has(expr.name)) {
            expr = {
              kind: 'ConstructExpr',
              className: expr.name,
              args,
              line: expr.line,
              col: expr.col
            };
          } else if (expr.kind === 'Identifier') {
            expr = {
              kind: 'CallExpr',
              callee: expr.name,
              args,
              line: expr.line,
              col: expr.col
            };
          } else {
            errorAt(expr, 'Only named function or method calls are supported');
          }
        } else if (match('DOT') || match('ARROW')) {
          const opTok = tokens[pos - 1];
          const memberTok = expect('IDENT', null, `Expected member name after '${opTok.value}'`);
          if (!memberTok) break;
          if (match('LPAREN')) {
            const args = [];
            if (!check('RPAREN')) {
              do {
                args.push(parseExpression());
              } while (match('COMMA'));
            }
            expect('RPAREN', ')', "Expected ')' after method arguments");
            expr = {
              kind: 'MethodCallExpr',
              object: expr,
              method: memberTok.value,
              args,
              viaArrow: opTok.type === 'ARROW',
              line: memberTok.line,
              col: memberTok.col
            };
          } else {
            expr = {
              kind: 'MemberAccess',
              object: expr,
              member: memberTok.value,
              viaArrow: opTok.type === 'ARROW',
              line: memberTok.line,
              col: memberTok.col
            };
          }
        } else if (match('LBRACKET')) {
          const index = parseExpression();
          expect('RBRACKET', ']', "Expected ']' after array index");
          expr = {
            kind: 'ArrayAccess',
            target: expr,
            name: expr.kind === 'Identifier' ? expr.name : null,
            index,
            line: expr.line,
            col: expr.col
          };
        } else if (check('INC') || check('DEC')) {
          const opTok = advance();
          if (expr.kind !== 'Identifier' && expr.kind !== 'ArrayAccess' && expr.kind !== 'MemberAccess') {
            errorAt(opTok, `Invalid target for '${opTok.value}'`);
          }
          expr = {
            kind: 'UpdateExpr',
            operator: opTok.value,
            operand: expr,
            prefix: false,
            line: opTok.line,
            col: opTok.col
          };
        } else {
          break;
        }
      }
      return expr;
    }

    function parsePrimary() {
      const tok = peek();
      if (match('INT_LITERAL')) {
        return { kind: 'Literal', valueType: 'int', value: parseInt(tok.value, 10), line: tok.line, col: tok.col };
      }
      if (match('FLOAT_LITERAL')) {
        return { kind: 'Literal', valueType: 'double', value: parseFloat(tok.value), line: tok.line, col: tok.col };
      }
      if (match('STRING')) {
        return { kind: 'Literal', valueType: 'string', value: tok.value, line: tok.line, col: tok.col };
      }
      if (match('CHAR')) {
        return { kind: 'Literal', valueType: 'char', value: tok.value, line: tok.line, col: tok.col };
      }
      if (match('KEYWORD', 'true')) {
        return { kind: 'Literal', valueType: 'bool', value: true, line: tok.line, col: tok.col };
      }
      if (match('KEYWORD', 'false')) {
        return { kind: 'Literal', valueType: 'bool', value: false, line: tok.line, col: tok.col };
      }
      if (match('KEYWORD', 'this')) {
        return { kind: 'ThisExpr', line: tok.line, col: tok.col };
      }
      if (match('IDENT')) {
        return { kind: 'Identifier', name: tok.value, line: tok.line, col: tok.col };
      }
      if (match('LPAREN')) {
        const inner = parseExpression();
        expect('RPAREN', ')', "Expected ')' after expression");
        return inner;
      }

      errorAt(tok, `Unexpected token '${tok.value || tok.type}' in expression`);
      advance();
      return { kind: 'Literal', valueType: 'int', value: 0, line: tok.line, col: tok.col };
    }

    const ast = parseProgram();
    return { ast, errors };
  }

  return { parse };
});
