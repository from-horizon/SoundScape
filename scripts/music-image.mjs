export function musicImageFormat(bytes){
 if(bytes?.[0]===255&&bytes?.[1]===216)return {extension:'jpg',mime:'image/jpeg'};
 if(bytes?.length>=8&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return {extension:'png',mime:'image/png'};
 if(bytes?.length>=12&&bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP')return {extension:'webp',mime:'image/webp'};
 return null;
}
