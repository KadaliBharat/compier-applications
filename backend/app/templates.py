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
        "content": """public class Main {
    public static void main(String[] args) {
        System.out.println("Hello, World!");
        System.out.println("Welcome to Codz Java!");
    }
}
""",
    },
]

PYTHON_STARTER_FILES = [
    {
        "path": "main.py",
        "is_folder": False,
        "content": """print("Hello, World!")
print("Welcome to Codz Python!")
""",
    },
]
