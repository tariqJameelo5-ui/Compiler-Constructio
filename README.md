# Tariq Compiler

**Author:** Tariq Jameel  
**Roll No:** 2678  

A basic web-based C++ compiler and interactive pipeline inspector supporting functions, function overloading, recursion, OOP (`class`/`struct`, encapsulation, constructors, single inheritance, method overriding), arrays, loops, and `cin`/`cout`.

## Compiler Pipeline
1. **Lexical Analysis** (`src/lexer.js`) — Tokenizes C++ source code with line/column diagnostics.
2. **Syntax Analysis** (`src/parser.js`) — Builds an Abstract Syntax Tree (AST).
3. **Semantic Analysis** (`src/semantic.js`) — Builds scoped symbol tables, resolves overloads, and enforces access control.
4. **IR & Constant Folding** (`src/ir_codegen.js`) — Folds constant expressions and lowers AST to Three-Address Code.
5. **Virtual Machine** (`src/vm.js`) — Executes the IR safely in a step-bounded browser VM.

## Run Tests
```bash
node tests/run_tests.js
```
