const assert = require('assert');
const { compileAndRun } = require('../src/compiler');
const { EXAMPLES } = require('../src/examples');

let passed = 0;

function test(name, fn) {
  fn();
  passed++;
  console.log(`PASS: ${name}`);
}

test('Example 1: Hello Tariq Compiler & constant folding', () => {
  const res = compileAndRun(EXAMPLES[0].code);
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.errors.length, 0);
  assert.ok(res.optimizations.foldedCount >= 2, 'Expected constant expressions to fold');
  assert.ok(res.execution.output.includes('Welcome to Tariq Compiler (2026)!'));
  assert.ok(res.execution.output.includes('10 + 20 * 2 = 50'));
});

test('Example 2: OOP class, encapsulation, base ctor & inheritance', () => {
  const res = compileAndRun(EXAMPLES[1].code);
  assert.strictEqual(res.ok, true, res.errors.map((e) => e.message).join('; '));
  assert.ok(res.execution.output.includes('Tariq -> Balance: $750.5'));
  assert.ok(res.execution.output.includes('Sara -> Balance: $1200'));
  assert.ok(res.execution.output.includes('Sara savings rate: 4.5%'));
});

test('Example 3: Function overloading & recursion', () => {
  const res = compileAndRun(EXAMPLES[2].code);
  assert.strictEqual(res.ok, true, res.errors.map((e) => e.message).join('; '));
  assert.ok(res.execution.output.includes('Square area (5): 25'));
  assert.ok(res.execution.output.includes('Rect area (4x7): 28'));
  assert.ok(res.execution.output.includes('6! = 720'));
});

test('Example 4: Loops & Fibonacci', () => {
  const res = compileAndRun(EXAMPLES[3].code);
  assert.strictEqual(res.ok, true);
  assert.ok(res.execution.output.includes('0 1 1 2 3 5 8 13 21 34'));
});

test('Example 5: Arrays & cin input', () => {
  const res = compileAndRun(EXAMPLES[4].code, EXAMPLES[4].stdin);
  assert.strictEqual(res.ok, true);
  assert.ok(res.execution.output.includes('Total: 50'));
  assert.ok(res.execution.output.includes('Average: 10'));
});

test('Example 6: Error demo catches private member access', () => {
  const res = compileAndRun(EXAMPLES[5].code);
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.stageFailed, 'Semantic');
  assert.ok(res.errors.some((e) => e.message.includes('private')));
});

test('Struct defaults to public & constructor overloading works', () => {
  const code = `
    #include <iostream>
    using namespace std;
    struct Point {
      int x;
      int y;
      Point() : x(0), y(0) {}
      Point(int a, int b) : x(a), y(b) {}
      int sum() { return x + y; }
    };
    int main() {
      Point p1;
      Point p2(3, 4);
      p1.x = 10;
      cout << p1.sum() << "," << p2.sum();
      return 0;
    }
  `;
  const res = compileAndRun(code);
  assert.strictEqual(res.ok, true, res.errors.map((e) => e.message).join('; '));
  assert.strictEqual(res.execution.output, '10,7');
});

test('Method overriding in inheritance & implicit method calls', () => {
  const code = `
    #include <iostream>
    using namespace std;
    class Animal {
    protected:
      string kind;
    public:
      Animal(string k) : kind(k) {}
      virtual string speak() { return "..."; }
      void announce() { cout << kind << ":" << speak() << " "; }
    };
    class Dog : public Animal {
    public:
      Dog() : Animal("Dog") {}
      string speak() override { return "Woof"; }
    };
    int main() {
      Animal a("Cat");
      Dog d;
      cout << a.speak() << " " << d.speak();
      return 0;
    }
  `;
  const res = compileAndRun(code);
  assert.strictEqual(res.ok, true, res.errors.map((e) => e.message).join('; '));
  assert.strictEqual(res.execution.output, '... Woof');
});

test('Value semantics when passing object to function', () => {
  const code = `
    #include <iostream>
    using namespace std;
    class Box {
    public:
      int val;
      Box(int v) : val(v) {}
    };
    void mutateCopy(Box b) {
      b.val = 999;
    }
    int main() {
      Box orig(42);
      mutateCopy(orig);
      cout << orig.val;
      return 0;
    }
  `;
  const res = compileAndRun(code);
  assert.strictEqual(res.ok, true, res.errors.map((e) => e.message).join('; '));
  assert.strictEqual(res.execution.output, '42');
});

test('Function overload type matching (int vs double)', () => {
  const code = `
    #include <iostream>
    using namespace std;
    int add(int a, int b) { return a + b; }
    double add(double a, double b) { return a + b + 0.5; }
    int main() {
      cout << add(2, 3) << " " << add(2.0, 3.0);
      return 0;
    }
  `;
  const res = compileAndRun(code);
  assert.strictEqual(res.ok, true, res.errors.map((e) => e.message).join('; '));
  assert.strictEqual(res.execution.output, '5 5.5');
});

test('Access control catches private/protected violations', () => {
  const code = `
    class Base {
    private:
      int secret = 1;
    protected:
      int prot = 2;
    };
    class Child : public Base {
    public:
      int readProt() { return prot; }
      int readSecret() { return secret; }
    };
    int main() {
      Child c;
      return c.prot;
    }
  `;
  const res = compileAndRun(code);
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.stageFailed, 'Semantic');
  assert.ok(res.errors.some((e) => e.message.includes("private field 'secret'")));
  assert.ok(res.errors.some((e) => e.message.includes("protected member 'prot'")));
});

test('Integer division vs double division', () => {
  const code = `
    #include <iostream>
    using namespace std;
    int main() {
      int a = 5, b = 2;
      double c = 5.0;
      cout << (a / b) << " " << (c / b) << endl;
      return 0;
    }
  `;
  const res = compileAndRun(code);
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.execution.output.trim(), '2 2.5');
});

test('while, do-while, break, continue, and std::cout', () => {
  const code = `
    #include <iostream>
    int main() {
      int sum = 0;
      int i = 0;
      while (i < 6) {
        i++;
        if (i == 3) continue;
        if (i == 5) break;
        sum += i;
      }
      int d = 0;
      do { d++; } while (d < 2);
      std::cout << sum << "," << d;
      return 0;
    }
  `;
  const res = compileAndRun(code);
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.execution.output, '7,2');
});

test('Lexer, Parser, Semantic & Runtime error checks', () => {
  assert.strictEqual(compileAndRun(`int main() { string s = "hello; return 0; }`).stageFailed, 'Lexer');
  assert.strictEqual(compileAndRun(`int main() { int x = 5 return 0; }`).stageFailed, 'Parser');
  assert.strictEqual(compileAndRun(`void helper() { break; }`).stageFailed, 'Semantic');
  assert.strictEqual(compileAndRun(`int main() { int x = 0; cout << (10 / x); return 0; }`).stageFailed, 'Runtime');
  assert.strictEqual(compileAndRun(`int main() { while (true) {} return 0; }`, '', { maxSteps: 500 }).stageFailed, 'Runtime');
});

console.log(`\nAll ${passed} Tariq Compiler test suites passed!`);
