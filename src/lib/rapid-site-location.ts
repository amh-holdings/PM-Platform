/** Census geocoding supplies review candidates only; it does not establish the parcel or permitting authority. */
export type SiteLocationCandidate={address:string;latitude:number;longitude:number;geography:string;sourceUrl:string};
const validCoordinate=(value:unknown,limit:number):value is number=>typeof value==="number"&&Number.isFinite(value)&&Math.abs(value)<=limit;
export function geographicNames(geographies:unknown):string {
 if(!geographies||typeof geographies!=="object")return "";
 const records=geographies as Record<string,unknown>;
 return ["Incorporated Places","Counties","States"].flatMap(key=>Array.isArray(records[key])?(records[key] as Record<string,unknown>[]).map(row=>typeof row?.NAME==="string"?row.NAME:"").filter(Boolean):[]).join(", ");
}
export async function researchAddress(address:string,request:typeof fetch=fetch):Promise<SiteLocationCandidate[]> {
 const input=address.trim();
 if(input.length<8||input.length>100)throw Error("Enter a complete street address, city and state or ZIP, up to 100 characters.");
 const url="https://geocoding.geo.census.gov/geocoder/geographies/onelineaddress?"+new URLSearchParams({address:input,benchmark:"Public_AR_Current",vintage:"Current_Current",format:"json"});
 const response=await request(url,{signal:AbortSignal.timeout(8000),cache:"no-store",redirect:"error"});
 if(!response.ok)throw Error("Census address screening unavailable. Check the site evidence manually.");
 const data=await response.json();
 if(!Array.isArray(data?.result?.addressMatches))throw Error("Census returned an unexpected response.");
 return data.result.addressMatches.flatMap((match:Record<string,unknown>)=>{
   const coordinates=match?.coordinates as {x?:unknown;y?:unknown}|null;if(!validCoordinate(coordinates?.x,180)||!validCoordinate(coordinates?.y,90)||typeof match.matchedAddress!=="string")return [];
   return [{address:match.matchedAddress,latitude:coordinates.y,longitude:coordinates.x,geography:geographicNames(match.geographies),sourceUrl:url}];
 }).slice(0,8);
}
