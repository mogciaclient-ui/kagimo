import test from 'node:test';
import assert from 'node:assert/strict';
import {boundedText,boundedJson} from '../src/lib/request-body';
test('machine/admin bodies reject malformed and oversized chunked requests',async()=>{
 await assert.rejects(boundedJson(new Request('https://kagimo.app',{method:'POST',body:'{'})),{status:400});
 const stream=new ReadableStream({start(controller){controller.enqueue(new Uint8Array(100001));controller.close();}});
 await assert.rejects(boundedText(new Request('https://kagimo.app',{method:'POST',body:stream,duplex:'half'} as RequestInit)),{status:413});
 assert.deepEqual(await boundedJson(new Request('https://kagimo.app',{method:'POST',body:'{"name":"会社"}'})),{name:'会社'});
});
