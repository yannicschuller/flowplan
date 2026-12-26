import { readFileSync } from "node:fs";
import init, { Model } from "@ironcalc/wasm";
await init({ module_or_path: readFileSync("node_modules/@ironcalc/wasm/wasm_bg.wasm") });
const m = new Model("x","en","UTC","en"); m.newSheet();
m.setUserInput(0,20,3,"=SUM(A5,1)"); m.setUserInput(1,1,1,"=SUM(Sheet1!A5,Sheet1!A6)");m.setUserInput(1,2,1,"=SUM(Sheet1!#REF!,Sheet1!A6)");m.setUserInput(1,3,1,"=SUM(Sheet1!A3:A5,Sheet1!A6)");
m.deleteRows(0,5,1);
for (const lang of ["de","fr","es","it","en"]) { m.setLanguage(lang);m.setLocale(lang); console.log(lang,[[0,19,3],[1,1,1],[1,2,1],[1,3,1]].map(([s,r,c])=>m.getCellContent(s,r,c)+" = "+m.getFormattedCellValue(s,r,c))); }
const N=160000; const b=new Model("x","en","UTC","en"); b.pauseEvaluation(); for(let r=1;r<=N/10;r++)for(let c=1;c<=10;c++)b.setUserInput(0,r,c,c===10?`=SUM(A${r}:I${r})`:String(r)); b.resumeEvaluation();b.evaluate();
let t=performance.now(); b.pauseEvaluation(); b.setLanguage("de");console.log("lang",performance.now()-t);t=performance.now();b.setLocale("de");console.log("loc",performance.now()-t);b.resumeEvaluation();
