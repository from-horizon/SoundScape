import test from "node:test";
import assert from "node:assert/strict";
import { readHistory, rememberTrack } from "../src/soundscape/history.ts";
test("history keeps latest 50 unique tracks, newest first", () => {
 let ids = [];
 for(let i=0;i<60;i++) ids=rememberTrack(ids, String(i));
 assert.equal(ids.length,50); assert.equal(ids[0],"59"); assert.equal(ids[49],"10");
 ids=rememberTrack(ids,"20"); assert.equal(ids[0],"20"); assert.equal(ids.length,50);
 assert.equal(ids.filter(id=>id==="20").length,1);
 assert.deepEqual(readHistory(JSON.stringify(ids)),ids);
});
test("history tolerates corrupt storage and filters invalid entries", () => {
 for(const value of [null,"broken","{}","null"]) assert.deepEqual(readHistory(value),[]);
 assert.deepEqual(readHistory('["a",null,3,"a","b",""]'),["a","b"]);
});
