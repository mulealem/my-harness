import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import ts from "typescript";

/**
 * Aider-style repo map: every src file with the signatures of what it exports
 * (functions, types, classes, constants), not their implementations. Refreshed
 * after each verified issue, so the next session sees the interfaces without
 * reading every file.
 */
export async function generateRepoMap(productDir: string): Promise<string> {
  const files: string[] = [];
  async function walk(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.name.endsWith(".ts")) files.push(full);
    }
  }
  await walk(join(productDir, "src"));
  files.sort();
  const lines = ["# REPO MAP", "", "Signatures of what each src file exports. Read the file for the implementation."];
  for (const file of files) {
    const relative = file.slice(productDir.length + 1).replaceAll("\\", "/");
    const text = await readFile(file, "utf8");
    lines.push("", `## ${relative}`, "```ts");
    for (const line of signaturesOf(relative, text)) lines.push(line);
    lines.push("```");
  }
  const map = `${lines.join("\n")}\n`;
  const { writeTextAtomic } = await import("../util/fs.js");
  await writeTextAtomic(join(productDir, "REPO_MAP.md"), map);
  return map;
}

function signaturesOf(fileName: string, text: string): string[] {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  const out: string[] = [];
  const oneLine = (node: ts.Node) => node.getText(source).replace(/\s+/g, " ").trim();
  for (const statement of source.statements) {
    const statementModifiers = (statement as unknown as { modifiers?: ts.NodeArray<ts.ModifierLike> }).modifiers;
    const exported = statementModifiers?.some((mod) => mod.kind === ts.SyntaxKind.ExportKeyword) ?? false;
    if (!exported) continue;
    if (ts.isFunctionDeclaration(statement) && statement.name) {
      const params = statement.parameters.map((p) => oneLine(p)).join(", ");
      const ret = statement.type ? `: ${oneLine(statement.type)}` : "";
      const async = statement.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.AsyncKeyword) ? "async " : "";
      out.push(`${async}function ${statement.name.text}(${params})${ret}`);
    } else if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) {
      const header = statement.getText(source).split("{")[0].replace(/\s+/g, " ").trim();
      out.push(statement.getText(source).length < 500 ? statement.getText(source) : `${header} { ... }`);
    } else if (ts.isClassDeclaration(statement) && statement.name) {
      out.push(`class ${statement.name.text} {`);
      for (const member of statement.members) {
        if (!ts.isMethodDeclaration(member) && !ts.isPropertyDeclaration(member)) continue;
        const modifiers = member.modifiers?.map((m) => m.getText(source)).join(" ") ?? "";
        const name = member.name ? member.name.getText(source) : "?";
        if (ts.isPropertyDeclaration(member)) out.push(`  ${modifiers} ${name}${member.type ? `: ${oneLine(member.type)}` : ""}`.trim());
        else {
          const params = member.parameters.map((p) => oneLine(p)).join(", ");
          out.push(`  ${modifiers} ${name}(${params})${member.type ? `: ${oneLine(member.type)}` : ""}`.trim());
        }
      }
      out.push("}");
    } else if (ts.isVariableStatement(statement)) {
      out.push(oneLine(statement).split("=")[0].trim());
    } else if (ts.isEnumDeclaration(statement)) {
      out.push(`enum ${statement.name.text}`);
    }
  }
  return out.length > 0 ? out : ["(no exports)"];
}
