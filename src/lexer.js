(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.TariqLexer = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const KEYWORDS = new Set([
    'int', 'float', 'double', 'char', 'bool', 'string', 'void', 'const',
    'if', 'else', 'while', 'for', 'do', 'break', 'continue', 'return',
    'using', 'namespace', 'std', 'cout', 'cin', 'endl', 'true', 'false',
    'class', 'struct', 'public', 'private', 'protected', 'this', 'virtual', 'override'
  ]);

  const MULTI_CHAR_OPS = new Map([
    ['::', 'SCOPE_RES'],
    ['->', 'ARROW'],
    ['<<', 'SHIFT_LEFT'],
    ['>>', 'SHIFT_RIGHT'],
    ['==', 'EQ'],
    ['!=', 'NEQ'],
    ['<=', 'LTE'],
    ['>=', 'GTE'],
    ['&&', 'AND'],
    ['||', 'OR'],
    ['++', 'INC'],
    ['--', 'DEC'],
    ['+=', 'PLUS_ASSIGN'],
    ['-=', 'MINUS_ASSIGN'],
    ['*=', 'MUL_ASSIGN'],
    ['/=', 'DIV_ASSIGN'],
    ['%=', 'MOD_ASSIGN']
  ]);

  const SINGLE_CHAR_TOKENS = new Map([
    ['+', 'PLUS'],
    ['-', 'MINUS'],
    ['*', 'STAR'],
    ['/', 'SLASH'],
    ['%', 'PERCENT'],
    ['=', 'ASSIGN'],
    ['<', 'LT'],
    ['>', 'GT'],
    ['!', 'NOT'],
    ['.', 'DOT'],
    ['(', 'LPAREN'],
    [')', 'RPAREN'],
    ['{', 'LBRACE'],
    ['}', 'RBRACE'],
    ['[', 'LBRACKET'],
    [']', 'RBRACKET'],
    [';', 'SEMICOLON'],
    [',', 'COMMA'],
    [':', 'COLON']
  ]);

  function tokenize(source) {
    const tokens = [];
    const errors = [];
    let i = 0;
    let line = 1;
    let col = 1;
    const len = source.length;

    function peek(offset = 0) {
      return i + offset < len ? source[i + offset] : '';
    }

    function advance() {
      const ch = source[i++];
      if (ch === '\n') {
        line++;
        col = 1;
      } else {
        col++;
      }
      return ch;
    }

    function addToken(type, value, startLine, startCol) {
      tokens.push({ type, value, line: startLine, col: startCol });
    }

    function addError(message, errLine, errCol) {
      errors.push({ phase: 'Lexer', message, line: errLine, col: errCol });
    }

    while (i < len) {
      const ch = peek();

      if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
        advance();
        continue;
      }

      const startLine = line;
      const startCol = col;

      // Single-line comment
      if (ch === '/' && peek(1) === '/') {
        while (i < len && peek() !== '\n') {
          advance();
        }
        continue;
      }

      // Multi-line comment
      if (ch === '/' && peek(1) === '*') {
        advance();
        advance();
        let closed = false;
        while (i < len) {
          if (peek() === '*' && peek(1) === '/') {
            advance();
            advance();
            closed = true;
            break;
          }
          advance();
        }
        if (!closed) {
          addError('Unterminated block comment /* ... */', startLine, startCol);
        }
        continue;
      }

      // Preprocessor directive
      if (ch === '#') {
        let directive = '';
        while (i < len && peek() !== '\n') {
          directive += advance();
        }
        addToken('PREPROCESSOR', directive.trim(), startLine, startCol);
        continue;
      }

      // String literal
      if (ch === '"') {
        advance();
        let str = '';
        let closed = false;
        while (i < len) {
          const c = peek();
          if (c === '\n') {
            break;
          }
          if (c === '"') {
            advance();
            closed = true;
            break;
          }
          if (c === '\\') {
            advance();
            const esc = advance();
            switch (esc) {
              case 'n': str += '\n'; break;
              case 't': str += '\t'; break;
              case 'r': str += '\r'; break;
              case '\\': str += '\\'; break;
              case '"': str += '"'; break;
              case '0': str += '\0'; break;
              default: str += esc; break;
            }
          } else {
            str += advance();
          }
        }
        if (!closed) {
          addError('Unterminated string literal', startLine, startCol);
        } else {
          addToken('STRING', str, startLine, startCol);
        }
        continue;
      }

      // Char literal
      if (ch === "'") {
        advance();
        let charVal = '';
        if (i < len && peek() === '\\') {
          advance();
          const esc = advance();
          switch (esc) {
            case 'n': charVal = '\n'; break;
            case 't': charVal = '\t'; break;
            case '\\': charVal = '\\'; break;
            case "'": charVal = "'"; break;
            case '0': charVal = '\0'; break;
            default: charVal = esc; break;
          }
        } else if (i < len && peek() !== "'" && peek() !== '\n') {
          charVal = advance();
        }
        if (peek() !== "'") {
          addError('Invalid or unterminated character literal', startLine, startCol);
          while (i < len && peek() !== "'" && peek() !== '\n') {
            advance();
          }
          if (peek() === "'") advance();
        } else {
          advance();
          addToken('CHAR', charVal, startLine, startCol);
        }
        continue;
      }

      // Numbers (int or float)
      if (/[0-9]/.test(ch)) {
        let numStr = '';
        let isFloat = false;
        while (i < len && /[0-9]/.test(peek())) {
          numStr += advance();
        }
        if (peek() === '.' && /[0-9]/.test(peek(1))) {
          isFloat = true;
          numStr += advance();
          while (i < len && /[0-9]/.test(peek())) {
            numStr += advance();
          }
        }
        addToken(isFloat ? 'FLOAT_LITERAL' : 'INT_LITERAL', numStr, startLine, startCol);
        continue;
      }

      // Identifiers & Keywords
      if (/[A-Za-z_]/.test(ch)) {
        let ident = '';
        while (i < len && /[A-Za-z0-9_]/.test(peek())) {
          ident += advance();
        }
        if (KEYWORDS.has(ident)) {
          addToken('KEYWORD', ident, startLine, startCol);
        } else {
          addToken('IDENT', ident, startLine, startCol);
        }
        continue;
      }

      // Two-character operators
      const twoChar = ch + peek(1);
      if (MULTI_CHAR_OPS.has(twoChar)) {
        advance();
        advance();
        addToken(MULTI_CHAR_OPS.get(twoChar), twoChar, startLine, startCol);
        continue;
      }

      // Single-character operators/punctuation
      if (SINGLE_CHAR_TOKENS.has(ch)) {
        advance();
        addToken(SINGLE_CHAR_TOKENS.get(ch), ch, startLine, startCol);
        continue;
      }

      // Unknown character
      advance();
      addError(`Unexpected character '${ch}'`, startLine, startCol);
    }

    addToken('EOF', '', line, col);
    return { tokens, errors };
  }

  return { tokenize, KEYWORDS };
});
