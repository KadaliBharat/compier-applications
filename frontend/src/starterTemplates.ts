import { FileNode, Language, Project } from "./types";

export const GUEST_PYTHON_NODES: FileNode[] = [
  {
    id: "g-py-main",
    path: "main.py",
    name: "main.py",
    is_folder: false,
    content: `print("Hello, World!")
print("Welcome to Codz Python!")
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
    content: `public class Main {
    public static void main(String[] args) {
        System.out.println("Hello, World!");
        System.out.println("Welcome to Codz Java!");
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
  if (filePath.toLowerCase().endsWith(".docx")) {
    return "";
  }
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
