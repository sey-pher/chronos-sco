"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const base = path.resolve(__dirname, "..");
const read = file => new TextDecoder("utf-8", {fatal:true}).decode(fs.readFileSync(path.join(base, file)));
const asset = read("native/API.cls").split("ClassMethod Asset(")[1].split("ClassMethod Reply(")[0];
const routes = new Map(Array.from(asset.matchAll(/"([^"]+\.\w+)":"([^"]+)"/g), m => [m[1], m[2]]));
const types = {js:"text/javascript", html:"text/html", css:"text/css", json:"application/json"};
const files = fs.readdirSync(path.join(base,"web"),{withFileTypes:true}).filter(f=>f.isFile()).map(f=>f.name);

test("the native asset route and installer agree on limits for every shipped web file", () => {
  const limits = asset.match(/Set maxChars=\$Select\(mime="text\/javascript":(\d+),1:(\d+)\)/);
  assert.ok(limits, "Review the native size contract when changing Asset");
  assert.deepEqual(limits.slice(1).map(Number), [131072, 65536]);
  assert.match(asset, /If \(\$Length\(body\)\+\$Length\(chunk\)\)>maxChars Throw/);
  assert.match(read("jury.ps1"), /\$maxChars = if \(\$File\.Extension -ceq '\.js'\) \{ 131072 \} else \{ 65536 \}/);
  assert.deepEqual([...routes.keys()].sort(),files.slice().sort());
  for (const file of files) {
    const mime = routes.get(file);
    assert.equal(mime,types[path.extname(file).slice(1)],file);
    const limit = Number(limits[mime==="text/javascript" ? 1 : 2]);
    const size = read("web/"+file).length;
    assert.ok(size>0 && size<=limit, file+" would be rejected by SCO ("+size+" characters, limit "+limit+")");
  }
});

test("all five entry points load the desk dependencies from the authenticated route", () => {
  const root = new URL("https://warehouse.invalid/api/chronos-sco/v1/");
  for (const page of ["dashboard","index","rescue","resilience","dispatch"]) {
    const html = read("web/"+page+".html");
    const scripts = [];
    for (const [_,tag,url] of html.matchAll(/<(script|link)\b[^>]*?\b(?:src|href)=["']([^"']+)["']/gi)) {
      const resource = new URL(url,root);
      const file = resource.pathname.split("/").pop();
      assert.equal(resource.href,root.href+file,page+" "+url);
      assert.equal(routes.get(file),tag==="script" ? types.js : types.css,page+" "+file);
      if(tag==="script") scripts.push(file);
    }
    const ordered = ["desk-scope.js","sco-assistant.js","desk-ui.js"];
    assert.deepEqual(scripts.filter(file=>ordered.includes(file)),ordered,page);
    assert.ok(scripts.indexOf("desk-language.js")>=0 && scripts.indexOf("desk-language.js")<scripts.indexOf("desk-ui.js"),page);
  }
});
