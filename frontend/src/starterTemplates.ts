import { FileNode, Language, Project } from "./types";

export const GUEST_PYTHON_NODES: FileNode[] = [
  { id: "g-py-folder", path: "utils", name: "utils", is_folder: true, content: "" },
  { id: "g-py-init", path: "utils/__init__.py", name: "__init__.py", is_folder: false, content: "" },
  {
    id: "g-py-helper",
    path: "utils/math_helpers.py",
    name: "math_helpers.py",
    is_folder: false,
    content: `def fibonacci(n: int) -> list[int]:
    """Return the first n Fibonacci numbers."""
    seq = []
    a, b = 0, 1
    for _ in range(max(0, n)):
        seq.append(a)
        a, b = b, a + b
    return seq
`,
  },
  {
    id: "g-py-main",
    path: "main.py",
    name: "main.py",
    is_folder: false,
    content: `from utils.math_helpers import fibonacci

print("Welcome to Codz Python Compiler!")
name = input("Enter your name: ")
print(f"Hello, {name}! First 8 Fibonacci numbers:")
print(fibonacci(8))
`,
  },
];

export const GUEST_JAVA_NODES: FileNode[] = [
  { id: "g-java-src", path: "src", name: "src", is_folder: true, content: "" },
  {
    id: "g-java-main",
    path: "src/Main.java",
    name: "Main.java",
    is_folder: false,
    content: `import java.util.Scanner;

public class Main {
    public static void main(String[] args) {
        Greeter greeter = new Greeter("Codz Learner");
        greeter.greet();

        Scanner scanner = new Scanner(System.in);
        System.out.print("Enter a number for factorial: ");
        if (scanner.hasNextInt()) {
            int n = scanner.nextInt();
            System.out.println(n + "! = " + factorial(n));
        } else {
            System.out.println("Tip: Type a number in the Console or Stdin tab!");
        }
        scanner.close();
    }

    static long factorial(int n) {
        if (n <= 1) return 1;
        return n * factorial(n - 1);
    }
}
`,
  },
  {
    id: "g-java-greeter",
    path: "src/Greeter.java",
    name: "Greeter.java",
    is_folder: false,
    content: `public class Greeter {
    private final String name;

    public Greeter(String name) {
        this.name = name;
    }

    public void greet() {
        System.out.println("Hello, " + name + "! Welcome to Codz Java Compiler.");
    }
}
`,
  },
];

export function makeDefaultGuestProjects(): Project[] {
  return [
    {
      id: "guest-python",
      name: "Python Practice",
      language: "python",
      entry_file: "main.py",
      notes: "# Python Practice Notes\nWrite problem ideas, time complexity notes, or test cases here.",
      nodes: GUEST_PYTHON_NODES,
    },
    {
      id: "guest-java",
      name: "Java Practice",
      language: "java",
      entry_file: "src/Main.java",
      notes: "# Java Practice Notes\nMulti-file Java compilation works automatically across folders.",
      nodes: GUEST_JAVA_NODES,
    },
  ];
}

export function newFileStarter(filePath: string, language: Language): string {
  if (filePath.endsWith(".py")) {
    return `# ${filePath}\n\ndef main():\n    print("Running ${filePath}")\n\n\nif __name__ == "__main__":\n    main()\n`;
  }
  if (filePath.endsWith(".java")) {
    const fileName = filePath.split("/").pop() || "Solution.java";
    const className = fileName.replace(/\.java$/, "").replace(/[^A-Za-z0-9_]/g, "_") || "Solution";
    const parts = filePath.split("/");
    const pkgParts = parts.length > 1 && parts[0] !== "src" ? parts.slice(0, -1) : parts.slice(1, -1);
    const pkgLine = pkgParts.length > 0 ? `package ${pkgParts.join(".")};\n\n` : "";
    return `${pkgLine}public class ${className} {\n    public static void main(String[] args) {\n        System.out.println("Hello from ${className}!");\n    }\n}\n`;
  }
  return language === "java" ? "// New file\n" : "# New file\n";
}
