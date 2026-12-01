'use strict';
(() => {
  let sequence=0;
  class Peer {
    constructor({player,match,stream,signal,packet,change}){
      this.player=player;this.match=match;this.stream=stream;
      this.signal=signal;this.packet=packet;this.change=change;
      this.id=player===0?stream+':'+(++sequence):null;
      this.closed=false;this.ready=false;this.remoteStream=null;
      this.pending=[];this.serial=0;this.viewSequence=0;this.hasState=false;
      this.jobs=Promise.resolve();
      this.pc=new RTCPeerConnection({iceServers:[{urls:'stun:stun.cloudflare.com:3478'}]});
      this.pc.onicecandidate=event=>{
        if(!this.closed&&this.id&&event.candidate)
          this.emit({id:this.id,candidate:event.candidate.toJSON()});
      };
      this.pc.onconnectionstatechange=()=>this.update();
      this.pc.ondatachannel=event=>this.bind(event.channel);
      if(player===0){
        this.bind(this.pc.createDataChannel('control'));
        this.bind(this.pc.createDataChannel('state',{ordered:false,maxRetransmits:0}));
        this.jobs=this.jobs.then(async()=>{
          const offer=await this.pc.createOffer();
          if(this.closed)return;
          await this.pc.setLocalDescription(offer);
          this.emit({id:this.id,description:{type:'offer',sdp:this.pc.localDescription.sdp}});
        }).catch(()=>this.close());
      }
    }
    emit(data){
      if(!this.closed)Promise.resolve(this.signal(data)).catch(()=>{});
    }
    bind(channel){
      if(channel.label!=='control'&&channel.label!=='state'){channel.close();return;}
      if(this[channel.label]){channel.close();return;}
      this[channel.label]=channel;
      channel.onopen=()=>this.update();
      channel.onclose=()=>this.update();
      channel.onerror=()=>this.update();
      channel.onmessage=event=>{
        if(this.closed||typeof event.data!=='string'||event.data.length>400000)return;
        try{
          const data=JSON.parse(event.data);
          if(data&&typeof data==='object'&&data.match===this.match)this.packet(channel.label,data);
        }catch{}
      };
    }
    update(){
      const ready=!this.closed&&this.pc.connectionState==='connected'&&
        this.control?.readyState==='open'&&this.state?.readyState==='open';
      if(ready!==this.ready){this.ready=ready;this.change(ready);}
    }
    accept(data,remoteStream){
      this.jobs=this.jobs.then(async()=>{
        if(this.closed||!data||typeof data.id!=='string')return;
        if(this.id===null){
          if(data.description?.type==='offer'){this.id=data.id;this.remoteStream=remoteStream;}
          else {if(this.pending.length<64)this.pending.push({id:data.id,candidate:data.candidate});return;}
        }
        if(data.id!==this.id)return;
        this.remoteStream=remoteStream;
        if(data.description){
          await this.pc.setRemoteDescription(data.description);
          if(this.closed)return;
          for(const queued of this.pending.splice(0))
            if(queued.id===this.id&&queued.candidate)await this.pc.addIceCandidate(queued.candidate);
          if(data.description.type==='offer'){
            const answer=await this.pc.createAnswer();
            if(this.closed)return;
            await this.pc.setLocalDescription(answer);
            this.emit({id:this.id,description:{type:'answer',sdp:this.pc.localDescription.sdp}});
          }
        }else if(data.candidate){
          if(this.pc.remoteDescription)await this.pc.addIceCandidate(data.candidate);
          else if(this.pending.length<64)this.pending.push({id:data.id,candidate:data.candidate});
        }
      }).catch(()=>this.close());
      return this.jobs;
    }
    send(kind,data){
      const channel=this[kind];
      if(!this.ready||channel?.readyState!=='open')return false;
      if(channel.bufferedAmount>(kind==='state'?32768:8192))return false;
      const raw=JSON.stringify(data);
      const size=typeof TextEncoder==='function'?new TextEncoder().encode(raw).length:raw.length*3;
      if(size>(this.pc.sctp?.maxMessageSize||65536)){this.close();return false;}
      try{channel.send(raw);return true;}catch{this.close();return false;}
    }
    close(){
      if(this.closed)return;
      this.closed=true;this.pending=[];
      this.control?.close();this.state?.close();this.pc.close();this.update();
    }
  }
  globalThis.TetridgePeer=Peer;
})();
