import {ParticipantClient,MSG,assignmentHash} from 'file:///C:/Users/USER/projects/class-assignment/poc/collect-sync/sync_protocol.mjs'
const a=new ParticipantClient({clientId:'t',send:()=>{}})
a.join('s','x')
a.receive({sessionId:'s',type:MSG.WELCOME,token:'t',version:1,view:{assignment:{}},stateHash:assignmentHash(1,{})})
a.disconnect();a.reconnect();console.log('after reconnect',a.display().isLive)
a.receive({sessionId:'s',type:MSG.DELTA_BATCH,deltas:[]})
console.log('empty batch',a.display().isLive)
