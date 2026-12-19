"use server";

import {revalidatePath} from "next/cache";
import {bdClient} from "@/lib/bd-db";
import {readDbRole} from "@/lib/roles-server";
import {createClient} from "@/lib/supabase/server";
import {SCORECARD_FACTORS,type FeasibilityReview,type ScorecardItem} from "@/lib/feasibility-review";
import type {BdFormState} from "../../../form-state";

export async function recordFeasibility(id:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
  if(await readDbRole()!=="phil")return {error:"Not authorized."};
  const value=(key:string)=>String(form.get(key)??"").trim();
  const latitude=value("latitude"),longitude=value("longitude");
  const technology=value("technology"),decision=value("decision"),utility=value("utility_capacity");
  if(!["ground_mount","rooftop","bess_screening","other"].includes(technology) ||
    !["advance","hold","decline"].includes(decision)||!["unknown","documented"].includes(utility) ||
    Boolean(latitude)!==Boolean(longitude) ||
    (latitude&&(!Number.isFinite(Number(latitude))||Math.abs(Number(latitude))>90||
      !Number.isFinite(Number(longitude))||Math.abs(Number(longitude))>180)))return {error:"Check coordinates, technology, decision and utility evidence."};
  const scorecard=Object.keys(SCORECARD_FACTORS).map(factor=>({
    factor:factor as ScorecardItem["factor"],rating:value("rating_"+factor) as ScorecardItem["rating"],reason:value("reason_"+factor),
  }));
  if(scorecard.some(item=>!["green","yellow","red","unknown"].includes(item.rating)||!item.reason))return {error:"Complete all scorecard ratings and reasons."};
  const {error}=await bdClient(createClient()).from("feasibility_review_versions").insert({
    engagement_id:id,revision:value("revision"),address:value("address"),parcel_ids:value("parcel_ids"),
    latitude:latitude?Number(latitude):null,longitude:longitude?Number(longitude):null,
    technology:technology as FeasibilityReview["technology"],decision:decision as FeasibilityReview["decision"],
    size_basis:value("size_basis"),rationale:value("rationale"),layout_note:value("layout_note"),
    planning_note:value("planning_note"),utility_capacity:utility as FeasibilityReview["utility_capacity"],
    source_ids:form.getAll("source").map(String),review_url:value("review_url"),
    recipient:value("recipient")||null,public_data_as_of:value("data_as_of")||null,scorecard,
    next_steps:value("next_steps")||null,layout_evidence_id:value("layout")||null,
  });
  if(error)return {error:error.message};
  revalidatePath("/bd/engagements/"+id+"/feasibility");
  return {saved:Date.now()};
}

export async function retrieveSiteSources(id:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 const db=bdClient(createClient());
 const engagement=await db.from("service_engagements").select("service_codes").eq("id",id).maybeSingle();
 if(!engagement.data?.service_codes.includes("feasibility"))return {error:"Feasibility scope is unavailable."};
 const latitudeText=String(form.get("research_latitude")??"").trim(),longitudeText=String(form.get("research_longitude")??"").trim();
 if(!latitudeText||!longitudeText)return {error:"Enter coordinates for the public-data search."};
 const latitude=Number(latitudeText),longitude=Number(longitudeText);
 try{
  const {retrieveFeasibilitySources}=await import("@/lib/feasibility-sources");
  const observations=await retrieveFeasibilitySources({latitude,longitude,cookCounty:form.get("cook_county")==="on",
    parcelIds:String(form.get("research_parcels")??"").split(/[,\s]+/).filter(Boolean).map(pin=>pin.replaceAll("-",""))});
  const revision=new Date().toISOString()+"-"+crypto.randomUUID().slice(0,4);
  const {error}=await db.from("engineering_site_records").insert(observations.map(observation=>({
   engagement_id:id,kind:"constraint" as const,revision,title:observation.title,
   notes:"Public screening retrieved "+new Date().toISOString()+" at "+latitude+", "+longitude+". "+observation.summary,
   source_url:observation.source_url,status:"open" as const,
  })));
  if(error)return {error:error.message};
  revalidatePath("/bd/engagements/"+id+"/feasibility");
  revalidatePath("/bd/engagements/"+id+"/engineering");
  return {saved:Date.now()};
 }catch(error){return {error:error instanceof Error?error.message:"Public source retrieval failed."};}
}

export async function uploadFeasibilityLayout(id:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 const client=createClient(),db=bdClient(client);
 const engagement=await db.from("service_engagements").select("service_codes").eq("id",id).maybeSingle();
 if(!engagement.data?.service_codes.includes("feasibility"))return {error:"Feasibility scope is unavailable."};
 const file=form.get("image");
 if(!file||typeof file==="string"||file.size===0||file.size>4000000||!["image/png","image/jpeg"].includes(file.type))return {error:"Choose a PNG or JPEG no larger than 4 MB."};
 const signature=new Uint8Array(await file.slice(0,8).arrayBuffer());
 const png=signature.length===8&&[137,80,78,71,13,10,26,10].every((byte,i)=>signature[i]===byte);
 const jpeg=signature.length>=3&&signature[0]===255&&signature[1]===216&&signature[2]===255;
 if((file.type==="image/png"&&!png)||(file.type==="image/jpeg"&&!jpeg))return {error:"The uploaded file does not match its image format."};
 const path=id+"/"+crypto.randomUUID()+(file.type==="image/png"?".png":".jpg");
 const storage=client.storage.from("rapid-feasibility-layouts");
 const {error:uploadError}=await storage.upload(path,file,{contentType:file.type,upsert:false});
 if(uploadError)return {error:uploadError.message};
 const {error}=await db.from("feasibility_layout_evidence").insert({engagement_id:id,storage_path:path,
  title:String(form.get("layout_title")??"").trim(),source_url:String(form.get("layout_source")??"").trim(),source_date:String(form.get("layout_date")??"")});
 if(error){await storage.remove([path]);return {error:error.message};}
 revalidatePath("/bd/engagements/"+id+"/feasibility");
 return {saved:Date.now()};
}

export async function generateDrawingOverlay(id:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 const client=createClient(),db=bdClient(client);
 const {takeoffClient}=await import("@/lib/takeoff-db");const takeoff=takeoffClient(client);
 const engagement=await db.from("service_engagements").select("opportunity_id,project_id,service_codes").eq("id",id).maybeSingle();
 if(!engagement.data?.service_codes.includes("feasibility"))return {error:"Feasibility scope unavailable."};
 let opportunity=engagement.data.opportunity_id;
 if(!opportunity&&engagement.data.project_id){const linked=await db.from("bd_opportunities").select("id").eq("project_id",engagement.data.project_id).maybeSingle();opportunity=linked.data?.id??null;}
 if(!opportunity)return {error:"No linked opportunity drawing register."};
 const boundary=String(form.get("boundary")??""),overlays=form.getAll("overlay").map(String),ids=[boundary,...overlays];
 if(!boundary||ids.length>9||new Set(ids).size!==ids.length)return {error:"Choose distinct boundary and layout layers."};
 const sources=await takeoff.from("takeoff_sources").select("id,kind,source_crs_label").eq("opportunity_id",opportunity);
 if(sources.error)return {error:sources.error.message};
 const sourceIds=sources.data.filter(source=>["kml","kmz","geojson","shapefile"].includes(source.kind)&&source.source_crs_label!==null).map(source=>source.id);
 if(!sourceIds.length)return {error:"Upload a georeferenced drawing in the takeoff workspace."};
 const layers=await takeoff.from("takeoff_layers").select("id,name,feature_count").in("source_id",sourceIds).in("id",ids);
 if(layers.error||layers.data.length!==ids.length)return {error:"Drawing layers must belong to this site and use WGS84."};
 try{
  const drawings=await Promise.all(ids.map(async layerId=>{
   const layer=layers.data.find(item=>item.id===layerId)!;
   if(layer.feature_count>1000)throw Error("Drawing layer exceeds the planning overlay limit.");
   const result=await takeoff.from("takeoff_features").select("geojson").eq("layer_id",layerId).limit(1001);
   if(result.error||result.data.length!==layer.feature_count)throw Error("Drawing layer is incomplete; verify the takeoff import.");
   return {name:layer.name,geometries:result.data.map(row=>row.geojson as unknown as import("geojson").Geometry)};
  }));
  const {renderSiteLayout}=await import("@/lib/feasibility-layout");
  const result=await renderSiteLayout(drawings[0],drawings.slice(1),form.get("aerial")==="on");
  const path=id+"/"+crypto.randomUUID()+".png",storage=client.storage.from("rapid-feasibility-layouts");
  const uploaded=await storage.upload(path,result.png,{contentType:"image/png",upsert:false});
  if(uploaded.error)return {error:uploaded.error.message};
  const saved=await db.from("feasibility_layout_evidence").insert({engagement_id:id,storage_path:path,title:String(form.get("title")??"").trim(),
   source_url:String(form.get("drawing_source")??"").trim(),source_date:String(form.get("drawing_date")??""),boundary_layer_id:boundary,overlay_layer_ids:overlays,
   mapped_acres:result.areaAcres,mapped_perimeter_ft:result.perimeterFeet,aerial_status:result.aerialStatus,aerial_source_url:result.url});
  if(saved.error){await storage.remove([path]);return {error:saved.error.message};}
  revalidatePath("/bd/engagements/"+id+"/feasibility");return {saved:Date.now()};
 }catch(error){return {error:error instanceof Error?error.message:"Could not generate drawing overlay."};}
}
