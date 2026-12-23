import {createCanvas,loadImage} from "@napi-rs/canvas";
import type {Geometry,Position} from "geojson";
import {geometryAreaM2,geometryLengthM,toAcres,toFeet} from "./geo/measure";

export type SiteDrawing={name:string;geometries:Geometry[]};
const width=1000,height=660,mapHeight=600;
export function aerialFallbackUrl(url:string){return url.replace("https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage","https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/export");}
async function retrievePublicAerial(primary:string,request:typeof fetch){
 for(const url of [primary,aerialFallbackUrl(primary)]){
  try{
   const response=await request(url,{signal:AbortSignal.timeout(url===primary?8000:12000),cache:"no-store",redirect:"error"});
   if(!response.ok||!response.headers.get("content-type")?.startsWith("image/"))continue;
   const bytes=await response.arrayBuffer();if(bytes.byteLength>8000000)continue;
   const image=await loadImage(Buffer.from(bytes));if(image.width!==width||image.height!==mapHeight)continue;
   return {image,url};
  }catch{/* Try the other published USGS imagery service before reporting unavailable. */}
 }
 return null;
}
function parts(geometry:Geometry):Position[][]{
 switch(geometry.type){
  case "Point":return [[geometry.coordinates]];
  case "MultiPoint":return geometry.coordinates.map(point=>[point]);
  case "LineString":return [geometry.coordinates];
  case "MultiLineString":case "Polygon":return geometry.coordinates;
  case "MultiPolygon":return geometry.coordinates.flat();
  case "GeometryCollection":return geometry.geometries.flatMap(parts);
 }
}
function mercator(point:Position):[number,number]{
 const [lon,lat]=point;
 if(!Number.isFinite(lon)||!Number.isFinite(lat)||Math.abs(lon)>180||Math.abs(lat)>85)throw Error("Select georeferenced WGS84 drawings within supported latitude bounds.");
 return [lon*20037508.342789244/180,6378137*Math.log(Math.tan(Math.PI/4+lat*Math.PI/360))];
}
export function prepareSiteLayout(boundary:SiteDrawing,overlays:SiteDrawing[]){
 if(!boundary.geometries.length||boundary.geometries.length>250||boundary.geometries.some(g=>g.type!=="Polygon"&&g.type!=="MultiPolygon"))throw Error("Choose a parcel or site boundary polygon layer.");
 if(overlays.length>8)throw Error("Choose up to eight layout layers.");
 const all=[boundary,...overlays];
 const paths=all.map(layer=>({name:layer.name,paths:layer.geometries.flatMap(parts).map(path=>path.map(mercator))}));
 const points=paths.flatMap(layer=>layer.paths.flat());
 if(!points.length||points.length>100000)throw Error("Drawing is empty or exceeds the planning overlay limit.");
 let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
 for(const [x,y] of points){minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);}
 if(Math.max(maxX-minX,maxY-minY)>50000)throw Error("Drawings span more than 50 km; check coordinate system and selected site.");
 const extentWidth=Math.max(maxX-minX,(maxY-minY)*width/mapHeight,10)*1.15,extentHeight=extentWidth*mapHeight/width;
 const centerX=(minX+maxX)/2,centerY=(minY+maxY)/2;
 const bbox=[centerX-extentWidth/2,centerY-extentHeight/2,centerX+extentWidth/2,centerY+extentHeight/2];
 const url="https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage?"+new URLSearchParams({bbox:bbox.join(","),bboxSR:"3857",imageSR:"3857",size:`${width},${mapHeight}`,format:"jpg",f:"image"}).toString();
 const areaAcres=boundary.geometries.reduce((sum,g)=>sum+toAcres(geometryAreaM2(g)),0);
 const perimeterFeet=boundary.geometries.reduce((sum,g)=>sum+toFeet(geometryLengthM(g)),0);
 if(!Number.isFinite(areaAcres)||areaAcres<=0||!Number.isFinite(perimeterFeet))throw Error("Boundary has no valid measured area.");
 return {paths,bbox,url,areaAcres,perimeterFeet};
}
export async function renderSiteLayout(boundary:SiteDrawing,overlays:SiteDrawing[],withAerial:boolean,request:typeof fetch=fetch){
 const plan=prepareSiteLayout(boundary,overlays),canvas=createCanvas(width,height),ctx=canvas.getContext("2d");
 ctx.fillStyle="#e7ece4";ctx.fillRect(0,0,width,mapHeight);
 let aerialStatus:"available"|"unavailable"|"not_requested"=withAerial?"unavailable":"not_requested";
 const aerial=withAerial?await retrievePublicAerial(plan.url,request):null;
 if(aerial){ctx.drawImage(aerial.image,0,0,width,mapHeight);aerialStatus="available";}
 const [left,bottom,right,top]=plan.bbox;
 const colors=["#f0bb3d","#45d8ff","#ff6666","#50e282","#e691ff","#ffffff","#ffa559","#4b9eff","#ff94c2"];
 plan.paths.forEach((layer,index)=>{
  ctx.strokeStyle=colors[index];ctx.fillStyle=colors[index];ctx.lineWidth=index===0?4:2;
  for(const path of layer.paths){
   if(!path.length)continue;
   ctx.beginPath();path.forEach(([x,y],i)=>{const px=(x-left)/(right-left)*width,py=(top-y)/(top-bottom)*mapHeight;if(i===0)ctx.moveTo(px,py);else ctx.lineTo(px,py);});
   if(path.length===1){const [x,y]=path[0];ctx.arc((x-left)/(right-left)*width,(top-y)/(top-bottom)*mapHeight,4,0,Math.PI*2);ctx.fill();}else ctx.stroke();
  }
 });
 ctx.fillStyle="rgba(23,36,62,0.85)";ctx.fillRect(15,15,300,plan.paths.length*22+12);
 ctx.font="14px sans-serif";
 plan.paths.forEach((layer,index)=>{ctx.fillStyle=colors[index];ctx.fillRect(25,25+index*22,12,12);ctx.fillStyle="#ffffff";ctx.fillText(layer.name.slice(0,34),45,36+index*22);});
 ctx.fillStyle="#17243e";ctx.fillRect(0,mapHeight,width,height-mapHeight);ctx.fillStyle="#ffffff";ctx.font="16px sans-serif";
 ctx.fillText(`Planning overlay | ${plan.areaAcres.toFixed(2)} mapped acres | ${plan.perimeterFeet.toFixed(0)} LF of polygon rings`,18,622);
 ctx.font="13px sans-serif";ctx.fillText(aerialStatus==="available"?"USGS aerial retrieved; capture date and site conditions require review.":"Geometry only — aerial not retained. Verify survey, site boundaries and field conditions.",18,644);
 return {...plan,url:aerial?.url??plan.url,aerialStatus,png:canvas.toBuffer("image/png")};
}

/** Coordinate-only aerial context. Never infer a property boundary or array from a point. */
export async function renderSitePoint(latitude:number,longitude:number,request:typeof fetch=fetch){
 if(!Number.isFinite(latitude)||!Number.isFinite(longitude)||Math.abs(latitude)>85||Math.abs(longitude)>180)return null;
 const [x,y]=mercator([longitude,latitude]);
 const span=600; // Display extent in projected meters, not a parcel measurement.
 const bbox=[x-span/2,y-span*mapHeight/width/2,x+span/2,y+span*mapHeight/width/2];
 const url="https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage?"+new URLSearchParams({bbox:bbox.join(","),bboxSR:"3857",imageSR:"3857",size:`${width},${mapHeight}`,format:"jpg",f:"image"});
 try{
  const aerial=await retrievePublicAerial(url,request);if(!aerial)return null;
  const canvas=createCanvas(width,height),ctx=canvas.getContext("2d");ctx.drawImage(aerial.image,0,0,width,mapHeight);
  ctx.beginPath();ctx.arc(width/2,mapHeight/2,10,0,Math.PI*2);ctx.fillStyle="#ffb830";ctx.fill();ctx.strokeStyle="#17243e";ctx.lineWidth=3;ctx.stroke();
  ctx.fillStyle="#17243e";ctx.fillRect(0,mapHeight,width,height-mapHeight);ctx.fillStyle="#fff";ctx.font="16px sans-serif";
  ctx.fillText(`Reviewed site point | ${latitude.toFixed(6)}, ${longitude.toFixed(6)} | USGS aerial context`,18,622);
  ctx.font="13px sans-serif";ctx.fillText("Planning context only. No parcel boundary or layout inferred. Imagery capture date requires review.",18,644);
  return {png:canvas.toBuffer("image/png"),url:aerial.url};
 }catch{return null;}
}
