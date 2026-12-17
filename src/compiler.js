(function (root, factory) {
  const api = factory(
    typeof require === 'function' ? require('./lexer') : root.TariqLexer,
    typeof require === 'function' ? require('./parser') : root.TariqParser,
    typeof require === 'function' ? require('./semantic') : root.TariqSemantic,
    typeof require === 'function' ? require('./ir_codegen') : root.TariqIR,
    typeof require === 'function' ? require('./vm') : root.TariqVM
  );
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.TariqCompilerEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Lexer, Parser, Semantic, IR, VM) {
  'use strict';

  function compileAndRun(source, stdinText = '', options = {}) {
    const startTotal = Date.now();

    // 1. Lexical Analysis
    const lexRes = Lexer.tokenize(source);

    // 2. Syntax Analysis (Parsing)
    const parseRes = Parser.parse(lexRes.tokens);

    // 3. Semantic Analysis
    let semRes = { errors: [], warnings: [], symbols: [], functions: [] };
    if (parseRes.errors.length === 0) {
      semRes = Semantic.analyze(parseRes.ast);
    }

    const allErrors = [
      ...lexRes.errors,
      ...parseRes.errors,
      ...semRes.errors
    ];

    if (allErrors.length > 0) {
      return {
        ok: false,
        stageFailed: allErrors[0].phase,
        errors: allErrors,
        warnings: semRes.warnings,
        tokens: lexRes.tokens,
        ast: parseRes.ast,
        symbols: semRes.symbols,
        ir: [],
        irFormatted: [],
        optimizations: { foldedCount: 0 },
        execution: null,
        compileTimeMs: Date.now() - startTotal
      };
    }

    // 4. IR Generation & Constant Folding
    const irRes = IR.generateIR(parseRes.ast);
    const compileTimeMs = Date.now() - startTotal;

    // 5. Execute in VM (unless compileOnly is set)
    let execution = null;
    if (!options.compileOnly) {
      const runStart = Date.now();
      execution = VM.execute(irRes.instructions, stdinText, {
        ...options,
        classDefs: irRes.classDefs
      });
      execution.runTimeMs = Date.now() - runStart;
    }

    return {
      ok: execution ? execution.ok : true,
      stageFailed: execution && !execution.ok ? 'Runtime' : null,
      errors: [],
      warnings: semRes.warnings,
      tokens: lexRes.tokens,
      ast: parseRes.ast,
      symbols: semRes.symbols,
      ir: irRes.instructions,
      irFormatted: irRes.formatted,
      optimizations: irRes.optimizations,
      execution,
      compileTimeMs
    };
  }

  return { compileAndRun };
});
