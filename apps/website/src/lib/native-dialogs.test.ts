// @vitest-environment node
import {readFileSync, readdirSync} from "node:fs";
import {resolve} from "node:path";
import ts from "typescript";
import {expect, test} from "vitest";

test("application UI does not reintroduce browser-native dialogs", () => {
  const root = resolve("apps/website/src");
  const violations: string[] = [];
  for (const relative of readdirSync(root, {recursive: true})) {
    if (typeof relative !== "string" || !relative.endsWith(".tsx") || relative.includes(".test.")) continue;
    const file = ts.createSourceFile(relative, readFileSync(resolve(root, relative), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const locallyDeclared = new Set<string>();
    function declarations(node: ts.Node) {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) locallyDeclared.add(node.name.text);
      ts.forEachChild(node, declarations);
    }
    declarations(file);
    function visit(node: ts.Node) {
      if (ts.isCallExpression(node)) {
        const callee = node.expression;
        const native = ts.isPropertyAccessExpression(callee)
          ? ["window", "globalThis"].includes(callee.expression.getText(file)) && ["confirm", "prompt", "alert"].includes(callee.name.text)
          : ts.isIdentifier(callee) && ["confirm", "prompt", "alert"].includes(callee.text) && !locallyDeclared.has(callee.text);
        if (native) violations.push(`${relative}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`);
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
  }
  expect(violations).toEqual([]);
});
