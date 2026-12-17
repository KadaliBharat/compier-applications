"""Starter project templates for Java and Python practice."""

JAVA_STARTER_FILES = [
    {
        "path": "src",
        "is_folder": True,
        "content": "",
    },
    {
        "path": "src/Main.java",
        "is_folder": False,
        "content": """import java.util.Scanner;

public class Main {
    public static void main(String[] args) {
        Greeter greeter = new Greeter("Codz Learner");
        greeter.greet();

        // Interactive input example (works live in the Console!)
        Scanner scanner = new Scanner(System.in);
        System.out.print("Enter a number to compute its factorial: ");
        if (scanner.hasNextInt()) {
            int n = scanner.nextInt();
            System.out.println(n + "! = " + factorial(n));
        } else {
            System.out.println("Tip: Type a number in the Console or Stdin tab next time!");
        }
        scanner.close();
    }

    static long factorial(int n) {
        if (n <= 1) return 1;
        return n * factorial(n - 1);
    }
}
""",
    },
    {
        "path": "src/Greeter.java",
        "is_folder": False,
        "content": """public class Greeter {
    private final String name;

    public Greeter(String name) {
        this.name = name;
    }

    public void greet() {
        System.out.println("Hello, " + name + "! Welcome to Java Practice.");
    }
}
""",
    },
]

PYTHON_STARTER_FILES = [
    {
        "path": "utils",
        "is_folder": True,
        "content": "",
    },
    {
        "path": "utils/__init__.py",
        "is_folder": False,
        "content": "",
    },
    {
        "path": "utils/math_helpers.py",
        "is_folder": False,
        "content": """def fibonacci(n: int) -> list[int]:
    \"\"\"Return the first n Fibonacci numbers.\"\"\"
    seq = []
    a, b = 0, 1
    for _ in range(max(0, n)):
        seq.append(a)
        a, b = b, a + b
    return seq
""",
    },
    {
        "path": "main.py",
        "is_folder": False,
        "content": """from utils.math_helpers import fibonacci

print("Welcome to Python Practice!")
name = input("What is your name? ")
print(f"Hello, {name}! Here are the first 8 Fibonacci numbers:")
print(fibonacci(8))
""",
    },
]
