export function voiceErrorCode(error){
 for(const value of [error?.code,error?.message])if(typeof value==='string'&&/^[a-z_]{1,80}$/.test(value))return value;
 return 'response_unavailable';
}
export const voiceDisconnected=({closed=false,error}={})=>closed||['call_ended','call_ended_during_speech'].includes(voiceErrorCode(error));
