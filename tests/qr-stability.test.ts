import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {act,create, type ReactTestRenderer} from 'react-test-renderer';
import {Login} from '../src/components/login';

test('two login tabs stop superseded QR polling instead of invalidating each other forever',async t=>{
 Object.assign(globalThis,{React,self:globalThis,IS_REACT_ACT_ENVIRONMENT:true});
 t.mock.timers.enable({apis:['setTimeout','setInterval','Date']});
 let creates=0,active='',redeems=0;
 const status=new Map<string,string>();
 t.mock.method(globalThis,'fetch',async(input:RequestInfo|URL)=>{
  const path=String(input);
  if(path==='/api/login/create'){
   for(const id of status.keys())status.set(id,'expired');
   active=`request-${++creates}`;status.set(active,'pending');
   return Response.json({id:active,number:40+creates,qr:'data:image/png;base64,AA==',expiresAt:new Date(Date.now()+60000).toISOString(),product:'milqa.'});
  }
  if(path.startsWith('/api/login/status?id='))return Response.json({status:status.get(path.split('=')[1])});
  if(path==='/api/login/redeem'){redeems++;return Response.json({redirect:'/complete'});}
  throw Error('Unexpected request '+path);
 });
 let view:ReactTestRenderer;
 await act(async()=>{view=create(React.createElement(React.Fragment,null,React.createElement(Login,{key:'tab-a'}),React.createElement(Login,{key:'tab-b'})));});
 try{
  assert.equal(creates,2);
  await act(async()=>{t.mock.timers.tick(1500);});
  assert.equal(creates,2,'a superseded tab must not create another request');
  assert.ok(JSON.stringify(view!.toJSON()).includes('このQRは利用できなくなりました'));
  await act(async()=>{t.mock.timers.tick(20000);});
  assert.equal(creates,2,'polling must not start a refresh loop');
  assert.equal(redeems,0,'an expired request must never be redeemed');
  const retry=view!.root.findAllByType('button').find(b=>b.props.children==='新しいQRを表示');
  assert.ok(retry);
  await act(async()=>{retry.props.onClick();});
  assert.equal(creates,3,'only an explicit retry creates another QR');
 }finally{await act(async()=>{view!.unmount();});}
});
