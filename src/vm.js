(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.TariqVM = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function execute(instructions, stdinText = '', options = {}) {
    const maxSteps = options.maxSteps || 200000;
    const maxCallDepth = options.maxCallDepth || 512;
    const classDefs = options.classDefs || {};

    const funcIndex = new Map();
    const labelIndex = new Map();

    instructions.forEach((ins, idx) => {
      if (ins.op === 'FUNC') {
        funcIndex.set(ins.name, idx);
      } else if (ins.op === 'LABEL') {
        labelIndex.set(ins.label, idx);
      }
    });

    if (!funcIndex.has('main')) {
      return {
        ok: false,
        output: '',
        exitCode: 1,
        steps: 0,
        runtimeError: "Runtime Error: Missing 'main()' function"
      };
    }

    const inputTokens = String(stdinText || '')
      .trim()
      .split(/\s+/)
      .filter((t) => t.length > 0);
    let inputCursor = 0;

    const globals = new Map();
    const frames = [];
    const paramQueue = [];
    const outputChunks = [];
    let steps = 0;

    function cloneObject(obj) {
      if (!obj || typeof obj !== 'object' || !obj.__class) return obj;
      const clonedFields = new Map();
      for (const [k, v] of obj.fields.entries()) {
        if (Array.isArray(v)) clonedFields.set(k, v.slice());
        else if (v && typeof v === 'object' && v.__class) clonedFields.set(k, cloneObject(v));
        else clonedFields.set(k, v);
      }
      return { __class: obj.__class, fields: clonedFields };
    }

    function createObject(className) {
      const chain = [];
      let cur = classDefs[className];
      const seen = new Set();
      while (cur && !seen.has(cur.name)) {
        seen.add(cur.name);
        chain.unshift(cur);
        cur = cur.baseClass ? classDefs[cur.baseClass] : null;
      }
      const fields = new Map();
      for (const c of chain) {
        for (const f of c.fields) {
          fields.set(f.name, f.isArray ? [] : f.defaultValue);
        }
      }
      return { __class: className, fields };
    }

    function coerce(val, type, isClassType = false) {
      if (isClassType || classDefs[type]) {
        return cloneObject(val);
      }
      switch (type) {
        case 'int':
          return typeof val === 'boolean'
            ? (val ? 1 : 0)
            : typeof val === 'string' && val.length === 1 && isNaN(Number(val))
              ? val.charCodeAt(0)
              : Math.trunc(Number(val) || 0);
        case 'float':
        case 'double':
          return typeof val === 'boolean' ? (val ? 1.0 : 0.0) : Number(val) || 0.0;
        case 'bool':
          return Boolean(val);
        case 'char':
          if (typeof val === 'number') return String.fromCharCode(val);
          return String(val || '\0').charAt(0);
        case 'string':
          return String(val ?? '');
        default:
          return val;
      }
    }

    function readOperand(op) {
      if (!op) return 0;
      if (op.kind === 'const') return op.value;
      if (op.kind === 'temp') {
        const frame = frames[frames.length - 1];
        return frame.temps.get(op.name);
      }
      if (op.kind === 'var') {
        if (op.name.startsWith('g::')) {
          return globals.get(op.name);
        }
        const frame = frames[frames.length - 1];
        return frame.locals.get(op.name);
      }
      return 0;
    }

    function writeSlot(slotName, value) {
      if (slotName.startsWith('g::')) {
        globals.set(slotName, value);
      } else {
        const frame = frames[frames.length - 1];
        frame.locals.set(slotName, value);
      }
    }

    function readSlot(slotName) {
      if (slotName.startsWith('g::')) {
        return globals.get(slotName);
      }
      const frame = frames[frames.length - 1];
      return frame.locals.get(slotName);
    }

    function defaultFor(type) {
      if (classDefs[type]) return createObject(type);
      switch (type) {
        case 'string': return '';
        case 'char': return '\0';
        case 'bool': return false;
        default: return 0;
      }
    }

    function formatForOutput(val) {
      if (typeof val === 'boolean') return val ? '1' : '0';
      if (val === undefined || val === null) return '';
      return String(val);
    }

    function readInputAs(type) {
      if (inputCursor >= inputTokens.length) {
        throw new Error(
          `Runtime Error: 'cin >>' expected input, but Stdin has no more values (provide space/newline-separated inputs in the Stdin box).`
        );
      }
      const raw = inputTokens[inputCursor++];
      if (type === 'int') {
        const n = parseInt(raw, 10);
        if (Number.isNaN(n)) {
          throw new Error(`Runtime Error: Invalid integer input '${raw}' for cin >>`);
        }
        return n;
      }
      if (type === 'float' || type === 'double') {
        const n = parseFloat(raw);
        if (Number.isNaN(n)) {
          throw new Error(`Runtime Error: Invalid floating-point input '${raw}' for cin >>`);
        }
        return n;
      }
      if (type === 'bool') {
        return raw !== '0' && raw.toLowerCase() !== 'false';
      }
      if (type === 'char') {
        return raw.charAt(0);
      }
      return raw;
    }

    try {
      // 1. Run global initializations before first FUNC
      let ip = 0;
      while (ip < instructions.length && instructions[ip].op !== 'FUNC') {
        const ins = instructions[ip];
        if (ins.op === 'DECL') {
          globals.set(ins.target, coerce(readOperand(ins.value), ins.varType, ins.isClassType));
        } else if (ins.op === 'NEW_OBJ') {
          globals.set(ins.target, createObject(ins.className));
        } else if (ins.op === 'ALLOC_ARR') {
          const sz = Math.max(0, Math.trunc(Number(readOperand(ins.size)) || 0));
          const arr = new Array(Math.max(sz, ins.elements.length)).fill(null).map(() => defaultFor(ins.varType));
          ins.elements.forEach((el, idx) => {
            arr[idx] = coerce(readOperand(el), ins.varType, ins.isClassType);
          });
          globals.set(ins.target, arr);
        }
        ip++;
      }

      // 2. Push main frame
      const mainIdx = funcIndex.get('main');
      frames.push({
        name: 'main',
        returnIp: instructions.length,
        returnTarget: null,
        locals: new Map(),
        temps: new Map()
      });
      ip = mainIdx + 1;

      while (ip < instructions.length && frames.length > 0) {
        steps++;
        if (steps > maxSteps) {
          throw new Error(`Runtime Error: Execution halted after ${maxSteps} steps (possible infinite loop).`);
        }

        const ins = instructions[ip];
        const frame = frames[frames.length - 1];

        switch (ins.op) {
          case 'LABEL':
            ip++;
            break;

          case 'DECL':
            writeSlot(ins.target, coerce(readOperand(ins.value), ins.varType, ins.isClassType));
            ip++;
            break;

          case 'NEW_OBJ': {
            const obj = createObject(ins.className);
            if (ins.isTemp) {
              frame.temps.set(ins.target, obj);
            } else {
              writeSlot(ins.target, obj);
            }
            ip++;
            break;
          }

          case 'GET_FIELD': {
            const obj = readOperand(ins.object);
            if (!obj || !obj.fields) {
              throw new Error(`Runtime Error: Cannot read field '${ins.field}' from null object`);
            }
            frame.temps.set(ins.target, obj.fields.get(ins.field));
            ip++;
            break;
          }

          case 'SET_FIELD': {
            const obj = readOperand(ins.object);
            if (!obj || !obj.fields) {
              throw new Error(`Runtime Error: Cannot write field '${ins.field}' on null object`);
            }
            const val = readOperand(ins.value);
            obj.fields.set(ins.field, ins.varType ? coerce(val, ins.varType) : val);
            ip++;
            break;
          }

          case 'ALLOC_ARR': {
            const sz = Math.max(0, Math.trunc(Number(readOperand(ins.size)) || 0));
            const len = Math.max(sz, ins.elements.length);
            const arr = new Array(len).fill(null).map(() => defaultFor(ins.varType));
            ins.elements.forEach((el, idx) => {
              arr[idx] = coerce(readOperand(el), ins.varType, ins.isClassType);
            });
            writeSlot(ins.target, arr);
            ip++;
            break;
          }

          case 'ASSIGN':
            writeSlot(ins.target, coerce(readOperand(ins.value), ins.varType, ins.isClassType));
            ip++;
            break;

          case 'MOV':
            frame.temps.set(ins.target, readOperand(ins.value));
            ip++;
            break;

          case 'LOAD_ARR': {
            const arrOrStr = readSlot(ins.array);
            const idx = Math.trunc(Number(readOperand(ins.index)) || 0);
            if (typeof arrOrStr === 'string') {
              if (idx < 0 || idx >= arrOrStr.length) {
                throw new Error(`Runtime Error: String index ${idx} out of bounds (length ${arrOrStr.length})`);
              }
              frame.temps.set(ins.target, arrOrStr.charAt(idx));
            } else if (Array.isArray(arrOrStr)) {
              if (idx < 0 || idx >= arrOrStr.length) {
                throw new Error(`Runtime Error: Array index ${idx} out of bounds (size ${arrOrStr.length})`);
              }
              frame.temps.set(ins.target, arrOrStr[idx]);
            } else {
              throw new Error(`Runtime Error: '${ins.array}' is not indexable`);
            }
            ip++;
            break;
          }

          case 'LOAD_ARR_VAL': {
            const arrOrStr = readOperand(ins.arrayVal);
            const idx = Math.trunc(Number(readOperand(ins.index)) || 0);
            if (typeof arrOrStr === 'string') {
              if (idx < 0 || idx >= arrOrStr.length) {
                throw new Error(`Runtime Error: String index ${idx} out of bounds`);
              }
              frame.temps.set(ins.target, arrOrStr.charAt(idx));
            } else if (Array.isArray(arrOrStr)) {
              if (idx < 0 || idx >= arrOrStr.length) {
                throw new Error(`Runtime Error: Array index ${idx} out of bounds`);
              }
              frame.temps.set(ins.target, arrOrStr[idx]);
            }
            ip++;
            break;
          }

          case 'STORE_ARR': {
            const arr = readSlot(ins.array);
            const idx = Math.trunc(Number(readOperand(ins.index)) || 0);
            if (!Array.isArray(arr) || idx < 0 || idx >= arr.length) {
              throw new Error(`Runtime Error: Array index ${idx} out of bounds`);
            }
            arr[idx] = coerce(readOperand(ins.value), ins.varType, ins.isClassType);
            ip++;
            break;
          }

          case 'UNOP': {
            const v = readOperand(ins.operand);
            let res = v;
            if (ins.opSymbol === '-') res = -Number(v);
            else if (ins.opSymbol === '+') res = +Number(v);
            else if (ins.opSymbol === '!') res = !v;
            frame.temps.set(ins.target, res);
            ip++;
            break;
          }

          case 'BINOP': {
            const a = readOperand(ins.left);
            const b = readOperand(ins.right);
            let res;
            if (ins.opSymbol === '+' && (typeof a === 'string' || typeof b === 'string')) {
              res = String(a) + String(b);
            } else {
              const na = typeof a === 'boolean' ? (a ? 1 : 0) : Number(a);
              const nb = typeof b === 'boolean' ? (b ? 1 : 0) : Number(b);
              switch (ins.opSymbol) {
                case '+': res = na + nb; break;
                case '-': res = na - nb; break;
                case '*': res = na * nb; break;
                case '/':
                  if (nb === 0) throw new Error('Runtime Error: Division by zero');
                  res = ins.isIntOp ? Math.trunc(na / nb) : na / nb;
                  break;
                case '%':
                  if (nb === 0) throw new Error('Runtime Error: Modulo by zero');
                  res = Math.trunc(na) % Math.trunc(nb);
                  break;
                case '==': res = a === b; break;
                case '!=': res = a !== b; break;
                case '<': res = a < b; break;
                case '<=': res = a <= b; break;
                case '>': res = a > b; break;
                case '>=': res = a >= b; break;
                default: res = 0;
              }
            }
            frame.temps.set(ins.target, res);
            ip++;
            break;
          }

          case 'JZ': {
            const cond = readOperand(ins.cond);
            if (!cond) {
              ip = labelIndex.get(ins.label);
            } else {
              ip++;
            }
            break;
          }

          case 'JNZ': {
            const cond = readOperand(ins.cond);
            if (cond) {
              ip = labelIndex.get(ins.label);
            } else {
              ip++;
            }
            break;
          }

          case 'JMP':
            ip = labelIndex.get(ins.label);
            break;

          case 'PRINT':
            outputChunks.push(formatForOutput(readOperand(ins.value)));
            ip++;
            break;

          case 'READ':
            writeSlot(ins.target, readInputAs(ins.varType));
            ip++;
            break;

          case 'READ_TEMP':
            frame.temps.set(ins.target, readInputAs(ins.varType));
            ip++;
            break;

          case 'READ_ARR': {
            const arr = readSlot(ins.target);
            const idx = Math.trunc(Number(readOperand(ins.index)) || 0);
            if (!Array.isArray(arr) || idx < 0 || idx >= arr.length) {
              throw new Error(`Runtime Error: Array index ${idx} out of bounds in cin >>`);
            }
            arr[idx] = readInputAs(ins.varType);
            ip++;
            break;
          }

          case 'PARAM':
            paramQueue.push(readOperand(ins.value));
            ip++;
            break;

          case 'CALL': {
            if (frames.length >= maxCallDepth) {
              throw new Error(`Runtime Error: Maximum recursion/call depth (${maxCallDepth}) exceeded`);
            }
            const calleeIdx = funcIndex.get(ins.callee);
            if (calleeIdx === undefined) {
              throw new Error(`Runtime Error: Undefined function '${ins.callee}'`);
            }
            const fnIns = instructions[calleeIdx];
            const args = paramQueue.splice(paramQueue.length - ins.argCount, ins.argCount);
            const newLocals = new Map();
            fnIns.params.forEach((p, idx) => {
              const rawArg = idx < args.length ? args[idx] : defaultFor(p.type);
              // Keep __this as live object reference; clone value-passed class params
              const val = p.name === '__this' || p.isArray
                ? rawArg
                : coerce(rawArg, p.type, p.isClassType);
              newLocals.set(p.slot, val);
            });
            frames.push({
              name: ins.callee,
              returnIp: ip + 1,
              returnTarget: ins.target,
              locals: newLocals,
              temps: new Map()
            });
            ip = calleeIdx + 1;
            break;
          }

          case 'RET': {
            const retVal = ins.value ? readOperand(ins.value) : 0;
            const popped = frames.pop();
            if (frames.length === 0) {
              return {
                ok: true,
                output: outputChunks.join(''),
                exitCode: typeof retVal === 'number' ? Math.trunc(retVal) : 0,
                steps,
                runtimeError: null
              };
            }
            const caller = frames[frames.length - 1];
            if (popped.returnTarget) {
              caller.temps.set(popped.returnTarget, retVal);
            }
            ip = popped.returnIp;
            break;
          }

          case 'END_FUNC':
            ip++;
            break;

          default:
            ip++;
            break;
        }
      }

      return {
        ok: true,
        output: outputChunks.join(''),
        exitCode: 0,
        steps,
        runtimeError: null
      };
    } catch (err) {
      return {
        ok: false,
        output: outputChunks.join(''),
        exitCode: 1,
        steps,
        runtimeError: err.message || String(err)
      };
    }
  }

  return { execute };
});
