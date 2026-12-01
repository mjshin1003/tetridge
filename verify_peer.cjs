'use strict';
const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict');
module.exports=(async()=>{
  const pcs=[],signals=[],changes=[],packets=[];
  class Channel{
    constructor(label,options){this.label=label;this.options=options;this.readyState='open';this.bufferedAmount=0;this.sent=[];}
    send(value){this.sent.push(JSON.parse(value));}
    close(){this.readyState='closed';this.onclose?.();}
  }
  class PC{
    constructor(){this.channels=[];this.candidates=[];this.connectionState='new';this.sctp={maxMessageSize:65536};pcs.push(this);}
    createDataChannel(label,options){const channel=new Channel(label,options);this.channels.push(channel);return channel;}
    async createOffer(){return {type:'offer',sdp:'host-offer'};}
    async createAnswer(){return {type:'answer',sdp:'guest-answer'};}
    async setLocalDescription(value){this.localDescription=value;}
    async setRemoteDescription(value){this.remoteDescription=value;}
    async addIceCandidate(value){assert.ok(this.remoteDescription);this.candidates.push(value);}
    close(){this.connectionState='closed';}
  }
  const context={RTCPeerConnection:PC,TextEncoder};
  vm.createContext(context);vm.runInContext(fs.readFileSync(__dirname+'/game-network.js','utf8'),context);
  const host=new context.TetridgePeer({player:0,match:1,stream:'host-stream',signal:value=>signals.push(value),
    packet:(...values)=>packets.push(values),change:value=>changes.push(value)});
  await host.jobs;
  assert.equal(signals[0].description.type,'offer');
  assert.equal(host.control.options,undefined,'controls use reliable ordered delivery');
  assert.equal(host.state.options.ordered,false);assert.equal(host.state.options.maxRetransmits,0);
  const guest=new context.TetridgePeer({player:1,match:1,stream:'guest-stream',signal:value=>signals.push(value),
    packet:(...values)=>packets.push(values),change:value=>changes.push(value)});
  const early={candidate:'candidate',sdpMid:'0',sdpMLineIndex:0};
  await guest.accept({id:host.id,candidate:early},'host-stream');
  assert.equal(pcs[1].candidates.length,0);
  await guest.accept(signals[0],'host-stream');
  assert.equal(pcs[1].candidates.length,1,'ICE received before SDP is applied after the offer');
  assert.equal(signals[1].description.type,'answer');
  await host.accept(signals[1],'guest-stream');
  assert.equal(host.remoteStream,'guest-stream');
  const before=pcs[0].candidates.length;
  await host.accept({id:'stale-negotiation',candidate:early},'guest-stream');
  assert.equal(pcs[0].candidates.length,before,'old negotiation candidates are ignored');
  pcs[0].connectionState='connected';host.update();assert.equal(host.ready,true);
  assert.equal(host.send('state',{match:1,sequence:1,snapshot:{players:[]}}),true);
  host.state.bufferedAmount=40000;
  assert.equal(host.send('state',{match:1,sequence:2}),false,'full state buffer drops the old frame');
  assert.equal(host.send('control',{match:1,sequence:3,action:'left'}),true,'controls remain independent');
  host.control.onmessage({data:JSON.stringify({match:0,action:'left'})});
  assert.equal(packets.length,0,'wrong match packets are ignored');
  host.control.onmessage({data:JSON.stringify({match:1,action:'left'})});
  assert.equal(packets.length,1);
  pcs[0].connectionState='disconnected';host.update();
  assert.equal(host.ready,false);assert.equal(host.send('control',{match:1}),false,'failed direct connection falls back');
  host.close();guest.close();assert.equal(pcs.every(pc=>pc.connectionState==='closed'),true);
  return 'PASS: direct channel negotiation, ICE ordering, separate control/state delivery, stale packets, backpressure and fallback.';
})();
