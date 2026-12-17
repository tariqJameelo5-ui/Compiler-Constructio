(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.TariqExamples = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const EXAMPLES = [
    {
      id: 'hello',
      title: '1. Hello Tariq Compiler',
      stdin: '',
      code: `#include <iostream>
using namespace std;

int main() {
    string name = "Tariq Compiler";
    int year = 2026;
    int sum = 10 + 20 * 2; // Constant-folded during IR stage

    cout << "Welcome to " << name << " (" << year << ")!" << endl;
    cout << "10 + 20 * 2 = " << sum << endl;
    return 0;
}`
    },
    {
      id: 'oop_class',
      title: '2. OOP: Class, Encapsulation & Inheritance',
      stdin: '',
      code: `#include <iostream>
using namespace std;

class Account {
private:
    double balance;
protected:
    string owner;
public:
    Account(string name, double initial) : owner(name), balance(initial) {}

    void deposit(double amount) {
        if (amount > 0) {
            this->balance += amount;
        }
    }

    double getBalance() {
        return balance;
    }

    void summary() {
        cout << owner << " -> Balance: $" << balance << endl;
    }
};

class SavingsAccount : public Account {
private:
    double rate;
public:
    SavingsAccount(string name, double initial, double r)
        : Account(name, initial), rate(r) {}

    void printRate() {
        cout << owner << " savings rate: " << rate << "%" << endl;
    }
};

int main() {
    Account acc("Tariq", 500.0);
    acc.deposit(250.5);
    acc.summary();

    SavingsAccount sav("Sara", 1000.0, 4.5);
    sav.deposit(200.0);
    sav.summary();
    sav.printRate();
    return 0;
}`
    },
    {
      id: 'functions_overload',
      title: '3. Functions, Overloading & Recursion',
      stdin: '',
      code: `#include <iostream>
using namespace std;

int area(int side) {
    return side * side;
}

int area(int width, int height) {
    return width * height;
}

int factorial(int n) {
    if (n <= 1) return 1;
    return n * factorial(n - 1);
}

int main() {
    cout << "Square area (5): " << area(5) << endl;
    cout << "Rect area (4x7): " << area(4, 7) << endl;
    cout << "6! = " << factorial(6) << endl;
    return 0;
}`
    },
    {
      id: 'fibonacci',
      title: '4. Loops & Fibonacci',
      stdin: '',
      code: `#include <iostream>
using namespace std;

int main() {
    int n = 10;
    int a = 0, b = 1;

    cout << "First " << n << " Fibonacci numbers:" << endl;
    for (int i = 0; i < n; i++) {
        cout << a << " ";
        int next = a + b;
        a = b;
        b = next;
    }
    cout << endl;
    return 0;
}`
    },
    {
      id: 'cin_arrays',
      title: '5. Arrays & cin Input',
      stdin: '5 12 8 15 5 10',
      code: `#include <iostream>
using namespace std;

int main() {
    int count;
    cin >> count;

    int scores[5];
    int total = 0;

    for (int i = 0; i < count && i < 5; i++) {
        cin >> scores[i];
        total += scores[i];
    }

    double avg = (total * 1.0) / count;
    cout << "Count: " << count << endl;
    cout << "Total: " << total << endl;
    cout << "Average: " << avg << endl;
    return 0;
}`
    },
    {
      id: 'error_demo',
      title: '6. Error Catching Demo',
      stdin: '',
      code: `#include <iostream>
using namespace std;

class Vault {
private:
    int pin = 1234;
};

int main() {
    Vault v;
    cout << v.pin; // Semantic error: private member access
    return 0;
}`
    }
  ];

  return { EXAMPLES };
});
