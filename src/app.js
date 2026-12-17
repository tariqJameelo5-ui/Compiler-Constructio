(function () {
  'use strict';

  const Engine = window.TariqCompilerEngine;
  const Examples = window.TariqExamples.EXAMPLES;

  const editor = document.getElementById('codeEditor');
  const lineNumbers = document.getElementById('lineNumbers');
  const stdinInput = document.getElementById('stdinInput');
  const exampleSelect = document.getElementById('exampleSelect');
  const runBtn = document.getElementById('runBtn');
  const compileOnlyBtn = document.getElementById('compileOnlyBtn');
  const clearBtn = document.getElementById('clearBtn');
  const cursorPos = document.getElementById('cursorPos');

  const statusSummary = document.getElementById('statusSummary');
  const diagnosticsBox = document.getElementById('diagnosticsBox');
  const consoleOutput = document.getElementById('consoleOutput');
  const runMetrics = document.getElementById('runMetrics');
  const tokenCountBadge = document.getElementById('tokenCountBadge');
  const tokensBody = document.getElementById('tokensBody');
  const astView = document.getElementById('astView');
  const symbolsBody = document.getElementById('symbolsBody');
  const irView = document.getElementById('irView');
  const optBadge = document.getElementById('optBadge');

  const stagePills = {
    lexer: document.querySelector('.stage-pill[data-stage="lexer"]'),
    parser: document.querySelector('.stage-pill[data-stage="parser"]'),
    semantic: document.querySelector('.stage-pill[data-stage="semantic"]'),
    ir: document.querySelector('.stage-pill[data-stage="ir"]'),
    vm: document.querySelector('.stage-pill[data-stage="vm"]')
  };

  function updateLineNumbers() {
    const lines = editor.value.split('\n').length;
    const nums = [];
    for (let i = 1; i <= lines; i++) {
      nums.push(String(i));
    }
    lineNumbers.textContent = nums.join('\n');
    lineNumbers.scrollTop = editor.scrollTop;
  }

  function updateCursor() {
    const pos = editor.selectionStart || 0;
    const before = editor.value.slice(0, pos);
    const lines = before.split('\n');
    const ln = lines.length;
    const col = lines[lines.length - 1].length + 1;
    cursorPos.textContent = `Ln ${ln}, Col ${col}`;
  }

  function setStageStates(states) {
    Object.keys(stagePills).forEach((key) => {
      const el = stagePills[key];
      el.classList.remove('pass', 'fail');
      if (states[key] === 'pass') el.classList.add('pass');
      else if (states[key] === 'fail') el.classList.add('fail');
    });
  }

  function renderTokens(tokens) {
    tokensBody.textContent = '';
    const visibleTokens = tokens.filter((t) => t.type !== 'EOF');
    tokenCountBadge.textContent = String(visibleTokens.length);

    visibleTokens.forEach((tok, idx) => {
      const tr = document.createElement('tr');
      const cells = [
        String(idx + 1),
        tok.type,
        tok.value,
        `${tok.line}:${tok.col}`
      ];
      cells.forEach((val) => {
        const td = document.createElement('td');
        td.textContent = val;
        tr.appendChild(td);
      });
      tokensBody.appendChild(tr);
    });
  }

  function renderSymbols(symbols) {
    symbolsBody.textContent = '';
    if (!symbols || symbols.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 5;
      td.textContent = 'No symbols recorded.';
      tr.appendChild(td);
      symbolsBody.appendChild(tr);
      return;
    }

    symbols.forEach((sym) => {
      const tr = document.createElement('tr');
      [sym.name, sym.kind, sym.type, sym.scope, String(sym.line)].forEach((val) => {
        const td = document.createElement('td');
        td.textContent = val;
        tr.appendChild(td);
      });
      symbolsBody.appendChild(tr);
    });
  }

  function renderPipelineResult(res, compileOnly) {
    renderTokens(res.tokens || []);
    astView.textContent = res.ast ? JSON.stringify(res.ast, null, 2) : '(No AST generated)';
    renderSymbols(res.symbols || []);

    const folded = res.optimizations ? res.optimizations.foldedCount : 0;
    optBadge.textContent = `${folded} constant${folded === 1 ? '' : 's'} folded`;
    irView.textContent =
      res.irFormatted && res.irFormatted.length > 0
        ? res.irFormatted.join('\n')
        : '(IR not generated due to earlier compilation errors)';

    // Diagnostics box
    diagnosticsBox.classList.add('hidden');
    diagnosticsBox.classList.remove('warn-only');
    diagnosticsBox.textContent = '';

    const stageOrder = ['lexer', 'parser', 'semantic', 'ir', 'vm'];
    const states = {};

    if (res.errors && res.errors.length > 0) {
      const failedKey = (res.stageFailed || 'lexer').toLowerCase();
      let hitFail = false;
      for (const s of stageOrder) {
        if (!hitFail && s === failedKey) {
          states[s] = 'fail';
          hitFail = true;
        } else if (!hitFail) {
          states[s] = 'pass';
        }
      }
      setStageStates(states);

      const errLines = res.errors.map(
        (e) => `[${e.phase} Error] Line ${e.line}, Col ${e.col}: ${e.message}`
      );
      if (res.warnings && res.warnings.length > 0) {
        res.warnings.forEach((w) => {
          errLines.push(`[${w.phase} Warning] Line ${w.line}, Col ${w.col}: ${w.message}`);
        });
      }
      diagnosticsBox.textContent = errLines.join('\n');
      diagnosticsBox.classList.remove('hidden');

      consoleOutput.textContent = 'Compilation failed. Fix the error(s) above and run again.';
      runMetrics.textContent = `Failed at ${res.stageFailed} · ${res.compileTimeMs} ms`;
      statusSummary.textContent = `${res.errors.length} error(s) in ${res.stageFailed}`;
      return;
    }

    // Compilation passed
    states.lexer = 'pass';
    states.parser = 'pass';
    states.semantic = 'pass';
    states.ir = 'pass';

    if (res.warnings && res.warnings.length > 0) {
      diagnosticsBox.textContent = res.warnings
        .map((w) => `[${w.phase} Warning] Line ${w.line}, Col ${w.col}: ${w.message}`)
        .join('\n');
      diagnosticsBox.classList.remove('hidden');
      diagnosticsBox.classList.add('warn-only');
    }

    if (compileOnly || !res.execution) {
      setStageStates(states);
      consoleOutput.textContent = 'Compile check passed with 0 errors.';
      runMetrics.textContent = `Compiled in ${res.compileTimeMs} ms · ${res.ir.length} IR instructions`;
      statusSummary.textContent = `Compiled cleanly (${res.compileTimeMs} ms)`;
      return;
    }

    if (!res.execution.ok) {
      states.vm = 'fail';
      setStageStates(states);
      diagnosticsBox.textContent =
        (diagnosticsBox.textContent ? diagnosticsBox.textContent + '\n' : '') +
        res.execution.runtimeError;
      diagnosticsBox.classList.remove('hidden');
      diagnosticsBox.classList.remove('warn-only');

      consoleOutput.textContent = res.execution.output || '(No output before runtime error)';
      runMetrics.textContent = `Exit code: ${res.execution.exitCode} · Steps: ${res.execution.steps}`;
      statusSummary.textContent = 'Runtime error';
      return;
    }

    states.vm = 'pass';
    setStageStates(states);
    consoleOutput.textContent =
      res.execution.output.length > 0
        ? res.execution.output
        : '(Program finished with no stdout output)';
    runMetrics.textContent = `Exit code: ${res.execution.exitCode} · Compile: ${res.compileTimeMs} ms · Run: ${res.execution.runTimeMs} ms · VM Steps: ${res.execution.steps}`;
    statusSummary.textContent = `Success · Exit ${res.execution.exitCode} (${res.execution.steps} steps)`;
  }

  function switchTab(tabName) {
    document.querySelectorAll('.tab').forEach((b) => {
      const isMatch = b.getAttribute('data-tab') === tabName;
      b.classList.toggle('active', isMatch);
      b.setAttribute('aria-selected', isMatch ? 'true' : 'false');
    });
    document.querySelectorAll('.tab-panel').forEach((p) => {
      p.classList.toggle('active', p.id === `panel-${tabName}`);
    });
  }

  function runPipeline(compileOnly = false, scrollOnMobile = false) {
    const res = Engine.compileAndRun(editor.value, stdinInput.value, { compileOnly });
    renderPipelineResult(res, compileOnly);
    if (scrollOnMobile && window.innerWidth <= 900) {
      switchTab('console');
      const outputPane = document.getElementById('outputPane');
      if (outputPane) {
        outputPane.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  }

  function loadExample(id) {
    const found = Examples.find((e) => e.id === id) || Examples[0];
    editor.value = found.code;
    stdinInput.value = found.stdin;
    updateLineNumbers();
    updateCursor();
    runPipeline(false);
  }

  // Populate example selector
  Examples.forEach((ex) => {
    const opt = document.createElement('option');
    opt.value = ex.id;
    opt.textContent = ex.title;
    exampleSelect.appendChild(opt);
  });

  // Tab switching
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchTab(btn.getAttribute('data-tab'));
    });
  });

  // Editor ergonomics
  editor.addEventListener('input', () => {
    updateLineNumbers();
    updateCursor();
  });
  editor.addEventListener('scroll', () => {
    lineNumbers.scrollTop = editor.scrollTop;
  });
  editor.addEventListener('click', updateCursor);
  editor.addEventListener('keyup', updateCursor);

  editor.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const start = editor.selectionStart;
      const end = editor.selectionEnd;
      editor.value = editor.value.slice(0, start) + '    ' + editor.value.slice(end);
      editor.selectionStart = editor.selectionEnd = start + 4;
      updateLineNumbers();
      updateCursor();
    } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      runPipeline(false);
    }
  });

  exampleSelect.addEventListener('change', () => {
    loadExample(exampleSelect.value);
  });

  runBtn.addEventListener('click', () => runPipeline(false, true));
  compileOnlyBtn.addEventListener('click', () => runPipeline(true, true));
  clearBtn.addEventListener('click', () => {
    editor.value = `#include <iostream>\nusing namespace std;\n\nint main() {\n    \n    return 0;\n}`;
    stdinInput.value = '';
    updateLineNumbers();
    updateCursor();
    setStageStates({});
    consoleOutput.textContent = 'Editor reset. Click "Compile & Run" to execute.';
    diagnosticsBox.classList.add('hidden');
    runMetrics.textContent = '';
    statusSummary.textContent = 'Ready';
  });

  // Initial boot
  loadExample(Examples[0].id);
})();
