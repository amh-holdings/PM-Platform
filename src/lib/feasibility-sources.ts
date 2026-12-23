import {geographicNames} from "./rapid-site-location";
// Public screening adapters adapted from the AMH Feasibility Kit.
// These capture observations for manual review; they cannot establish parcel ownership,
// legal zoning, utility capacity, wetland jurisdiction or site boundaries.
type Coordinates={latitude:number;longitude:number;parcelIds?:string[];cookCounty?:boolean};
export type SourceObservation={title:string;source_url:string;available:boolean;summary:string};
type Adapter={title:string;url:string;alternateUrl?:string;init?:RequestInit;read:(payload:unknown)=>string};

const endpoint=(base:string,params:Record<string,string>)=>base+"?"+new URLSearchParams(params).toString();
function object(data:unknown):Record<string,unknown>{
 if(!data||typeof data!=="object"||Array.isArray(data))throw new Error("Unexpected response.");
 const result=data as Record<string,unknown>;
 if(result.error||result.remark)throw new Error("Provider returned an error or incomplete data.");
 return result;
}
function features(payload:unknown,field:string){
 const data=object(payload);
 if(!Array.isArray(data.features))throw new Error("Features unavailable.");
 const labels=new Set<string>();
 for(const feature of data.features){
  const entry=object(feature),properties=object(entry.properties??entry.attributes??{});
  if(typeof properties[field]==="string"&&properties[field])labels.add(String(properties[field]));
 }
 return data.features.length===0?"No returned mapped features in the search envelope; coverage and field conditions need verification.":
  data.features.length+" mapped features returned. "+(labels.size?Array.from(labels).slice(0,15).join(", "):"Classification unavailable.");
}
function validSite(site:Coordinates){
 return Number.isFinite(site.latitude)&&Number.isFinite(site.longitude)&&Math.abs(site.latitude)<=90&&Math.abs(site.longitude)<=180;
}
export function publicFeasibilityAdapters(site:Coordinates):Adapter[]{
 if(!validSite(site))throw new Error("Use valid latitude and longitude.");
 const {latitude:lat,longitude:lon}=site;
 const envelope=[Math.max(-180,lon-.0015),Math.max(-90,lat-.0015),Math.min(180,lon+.0015),Math.min(90,lat+.0015)].join(",");
 const arc=(base:string,fields:string)=>endpoint(base,{geometry:envelope,geometryType:"esriGeometryEnvelope",inSR:"4326",outSR:"4326",
   spatialRel:"esriSpatialRelIntersects",outFields:fields,returnGeometry:"false",resultRecordCount:"100",f:"geojson"});
 const items:Adapter[]=[
  {title:"FEMA flood hazard screening",url:arc("https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28/query","FLD_ZONE,ZONE_SUBTY"),read:p=>features(p,"FLD_ZONE")},
  {title:"FEMA base flood elevation screening",url:endpoint("https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/16/query",{
    geometry:[Math.max(-180,lon-.01),Math.max(-90,lat-.01),Math.min(180,lon+.01),Math.min(90,lat+.01)].join(","),geometryType:"esriGeometryEnvelope",inSR:"4326",outSR:"4326",spatialRel:"esriSpatialRelIntersects",outFields:"ELEV,V_DATUM",returnGeometry:"false",f:"geojson"}),
   read:p=>{const data=object(p);if(!Array.isArray(data.features))throw new Error("BFE records unavailable.");const entries=data.features.flatMap(feature=>{const props=object(object(feature).properties);return typeof props.ELEV==="number"&&Number.isFinite(props.ELEV)?[`${props.ELEV} ft (${String(props.V_DATUM??"datum unverified")})`]:[];});if(!entries.length)throw new Error("No BFE line in the screening extent.");return "Nearby mapped base flood elevations: "+Array.from(new Set(entries)).join(", ")+". Confirm applicable site elevation and datum before design.";}},
  {title:"USFWS mapped wetlands",url:arc("https://fwspublicservices.wim.usgs.gov/wetlandsmapservice/rest/services/Wetlands/MapServer/0/query","ATTRIBUTE,WETLAND_TYPE"),read:p=>features(p,"WETLAND_TYPE")},
  {title:"Census TIGER road screening",url:arc("https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Transportation/MapServer/8/query","NAME"),read:p=>features(p,"NAME")},
  {title:"USGS elevation sample",url:endpoint("https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/getSamples",{
   geometry:JSON.stringify({points:[[lon,lat]],spatialReference:{wkid:4326}}),geometryType:"esriGeometryMultipoint",returnFirstValueOnly:"true",f:"json"}),
   read:p=>{const data=object(p);if(!Array.isArray(data.samples))throw new Error("No elevation samples.");const sample=data.samples[0];if(!sample||!Number.isFinite(Number(sample.value))||sample.value==="NoData")throw new Error("Elevation unavailable.");
    return "Point sample "+(Number(sample.value)*3.28084).toFixed(1)+" ft (converted from meters). Verify datum and topographic survey."}},
  {title:"USGS public aerial",url:endpoint("https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage",{
    bbox:envelope,bboxSR:"4326",imageSR:"3857",size:"1000,900",format:"jpgpng",f:"json"}),
   read:p=>{const data=object(p);if(typeof data.href!=="string")throw new Error("Imagery unavailable.");return "Aerial metadata returned for the search envelope. Open the source and review imagery capture date before use."}},
  {title:"USDA soil screening",url:"https://sdmdataaccess.sc.egov.usda.gov/Tabular/post.rest",
   init:{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({format:"JSON",query:
    "SELECT mu.muname, c.hydgrp, c.drainagecl FROM SDA_Get_Mukey_from_intersection_with_WktWgs84('POINT("+lon+" "+lat+")') k JOIN mapunit mu ON mu.mukey=k.mukey JOIN component c ON c.mukey=mu.mukey WHERE c.majcompflag='Yes'"})},
   read:p=>{const data=object(p);if(!Array.isArray(data.Table))throw new Error("Soil query unavailable.");
     return data.Table.length?data.Table.slice(0,6).map(row=>Array.isArray(row)?row.map(String).join(" / "):"Unrecognized soil result").join("; "):"No returned soil records at the point. Verify coverage and site conditions."}},
  {title:"OpenStreetMap nearby utility assets",url:endpoint("https://overpass-api.de/api/interpreter",{data:
   "[out:json][timeout:5];(nwr[power=substation](around:5000,"+lat+","+lon+");way[power~\"line|minor_line\"](around:1500,"+lat+","+lon+"););out center tags 50;"}),
   read:p=>{const data=object(p);if(!Array.isArray(data.elements))throw new Error("Utility asset response unavailable.");
    const substations=data.elements.filter(e=>e.tags?.power==="substation").map(e=>{
      const y=Number(e.lat??e.center?.lat),x=Number(e.lon??e.center?.lon);
      const radians=(value:number)=>value*Math.PI/180;
      const a=Math.sin(radians(y-lat)/2)**2+Math.cos(radians(lat))*Math.cos(radians(y))*Math.sin(radians(x-lon)/2)**2;
      const distance=Number.isFinite(x)&&Number.isFinite(y)&&Math.abs(x)<=180&&Math.abs(y)<=90?6371*2*Math.asin(Math.sqrt(Math.min(1,Math.max(0,a)))):null;
      const label=[e.tags?.name,e.tags?.voltage,e.tags?.operator].filter(Boolean).join(" / ")||"Unnamed";
      return {label,distance};
    }).sort((a,b)=>(a.distance??Infinity)-(b.distance??Infinity)).slice(0,6);
    return data.elements.length+" mapped utility features returned. Nearby mapped substations: "+(substations.map(item=>item.label+(item.distance===null?" (distance unknown)":` (${item.distance.toFixed(2)} km straight-line planning estimate)`)).join("; ")||"None returned")+". Confirm utility ownership, suitability and point of interconnection directly. Hosting capacity remains unknown."}},
 ];
 items.push({title:"US Census mapped jurisdiction candidates",url:endpoint("https://geocoding.geo.census.gov/geocoder/geographies/coordinates",{x:String(lon),y:String(lat),benchmark:"Public_AR_Current",vintage:"Current_Current",format:"json"}),
  read:p=>{const result=object(object(p).result);const names=geographicNames(result.geographies);if(!names)throw Error("Mapped geography unavailable.");return `Mapped geography: ${names}. Confirm applicable permitting and zoning authority directly.`;}});
 const bfe=items.find(item=>item.title==="FEMA base flood elevation screening");
 if(bfe)bfe.alternateUrl=bfe.url.replace("/16/query","/14/query");
 const aerial=items.find(item=>item.title==="USGS public aerial");
 if(aerial)aerial.alternateUrl=aerial.url.replace("https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage","https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/export");
 const utility=items.find(item=>item.title==="OpenStreetMap nearby utility assets");
 if(utility)utility.alternateUrl=utility.url.replace("https://overpass-api.de","https://overpass.kumi.systems");
 if(site.cookCounty){
  const pins=site.parcelIds??[];
  if(!pins.length||pins.length>20||pins.some(pin=>!/^\d{10}$/.test(pin)))throw new Error("Enter 1 to 20 verified Cook County 10-digit parcel identifiers.");
  items.push({title:"Cook County parcel records",url:endpoint("https://datacatalog.cookcountyil.gov/resource/77tz-riq7.geojson",{
   "$where":"pin10 in("+pins.map(pin=>"'"+pin+"'").join(",")+")","$limit":"20"}),
   read:p=>{const data=object(p);if(!Array.isArray(data.features))throw new Error("Parcel results unavailable.");
     const found=data.features.map(f=>String(f.properties?.pin10??"")).filter(pin=>pins.includes(pin));
     return "Matched "+found.length+" of "+pins.length+" requested parcel IDs; review the county geometry and ownership separately. Missing: "+pins.filter(pin=>!found.includes(pin)).join(", ")}});
 }
 return items;
}
export async function retrieveFeasibilitySources(site:Coordinates,request:typeof fetch=fetch):Promise<SourceObservation[]>{
 return Promise.all(publicFeasibilityAdapters(site).map(async item=>{
  const attempts=item.alternateUrl?[item.url,item.alternateUrl]:item.title.startsWith("FEMA")?[item.url,item.url]:[item.url];
  for(const url of attempts){
   try{
    const response=await request(url,{...item.init,signal:AbortSignal.timeout(7000),cache:"no-store",redirect:"error"});
    if(!response.ok)throw new Error("HTTP "+response.status);
    const summary=item.read(await response.json());
    return {title:item.title,source_url:url,available:true,summary};
   }catch{
    // Continue to the configured retry or fallback. A failed source yields an open observation.
   }
  }
  return {title:item.title,source_url:item.url,available:false,summary:"Source unavailable or response could not be validated. Use a reviewed manual source; no finding inferred."};
 }));
}
