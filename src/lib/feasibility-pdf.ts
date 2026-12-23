import {PDFDocument,StandardFonts,rgb,PDFString,type PDFImage} from "pdf-lib";
import {SCORECARD_FACTORS,type FeasibilityReview,type LayoutEvidence} from "./feasibility-review";

type Assets={logoWhite?:Uint8Array;logoBlack?:Uint8Array;layout?:Uint8Array;layoutEvidence?:LayoutEvidence;contextEvidence?:{label:string;sourceUrl:string};draft?:boolean;technologyLabel?:string};
export async function feasibilityPdf(review:FeasibilityReview,assets:Assets={}):Promise<Uint8Array>{
 const document=await PDFDocument.create();
 const regular=await document.embedFont(StandardFonts.Helvetica),bold=await document.embedFont(StandardFonts.HelveticaBold);
 const navy=rgb(31/255,42/255,68/255),gold=rgb(201/255,150/255,43/255),grey=rgb(.34,.34,.34);
 const paper=rgb(.956,.951,.929),white=rgb(1,1,1),lineColor=rgb(.84,.84,.84);
 const width=612,height=792,margin=50,bodyWidth=width-2*margin;
 const logoWhite=assets.logoWhite?await document.embedPng(assets.logoWhite):null;
 const logoBlack=assets.logoBlack?await document.embedPng(assets.logoBlack):null;
 const layout=assets.layout?(assets.layout[0]===0x89?await document.embedPng(assets.layout):await document.embedJpg(assets.layout)):null;
 const bodySize=10;
 function lines(input:string,maxWidth=bodyWidth,size=bodySize):string[]{
  const output:string[]=[];
  for(const paragraph of input.split(/\r?\n/)){
   let line="";
   for(const word of paragraph.split(/\s+/)){
    if(!word)continue;
    const proposed=line?line+" "+word:word;
    if(regular.widthOfTextAtSize(proposed,size)<=maxWidth){line=proposed;continue;}
    if(line)output.push(line);
    line="";
    for(const char of word){
     if(regular.widthOfTextAtSize(line+char,size)>maxWidth){output.push(line);line="";}
     line+=char;
    }
   }
   output.push(line);
  }
  return output;
 }
 function page(index:number){
  const pg=document.addPage([width,height]);
  pg.drawRectangle({x:0,y:height-31,width,height:31,color:navy});
  pg.drawRectangle({x:0,y:height-34,width,height:3,color:gold});
  if(logoWhite){const d=logoWhite.scaleToFit(55,25);pg.drawImage(logoWhite,{x:margin,y:height-28,width:d.width,height:d.height});}
  pg.drawText(assets.draft?"DRAFT - INTERNAL REVIEW":"Quick Feasibility Study",{x:assets.draft?width-margin-133:width-margin-96,y:height-20,font:regular,size:9,color:white});
  pg.drawText("Desktop planning screen. Survey, zoning, engineering and utility determinations require authoritative review.",
   {x:margin,y:28,font:regular,size:7,color:grey});
  pg.drawText("Page "+index,{x:width-margin-34,y:28,font:regular,size:7,color:grey});
  let y=height-62;
  function ensure(space:number){if(y-space<48)throw new Error("Content does not fit the three-page report. Shorten the reviewed wording before export.");}
  function title(label:string,size=14){ensure(size+12);pg.drawText(label,{x:margin,y,font:bold,size,color:navy});y-=size+10;}
  function paragraph(value:string,maxWidth=bodyWidth,size=bodySize){
   const wrapped=lines(value,maxWidth,size),leading=size+3;ensure(wrapped.length*leading+8);
   wrapped.forEach(line=>{pg.drawText(line,{x:margin,y,font:regular,size,color:navy});y-=leading;});y-=6;
  }
  function logo(image:PDFImage){const d=image.scaleToFit(100,48);pg.drawImage(image,{x:width-margin-d.width,y:height-111,width:d.width,height:d.height});}
  function banner(value:string){
   const wrapped=lines(value,bodyWidth-18,11),h=wrapped.length*14+12;ensure(h+10);
   pg.drawRectangle({x:margin,y:y-h,width:bodyWidth,height:h,color:navy});pg.drawRectangle({x:margin,y:y-h,width:bodyWidth,height:2,color:gold});
   wrapped.forEach((line,i)=>pg.drawText(line,{x:margin+9,y:y-13-i*14,font:bold,size:11,color:white}));y-=h+12;
  }
  function table(headers:string[],rows:string[][],colWidths:number[],ratings=false){
   const rowSize=9,leading=11;
   const drawRow=(cells:string[],index:number,header=false)=>{
    const wrapped=cells.map((cell,i)=>lines(cell,colWidths[i]-10,rowSize));
    const rowHeight=Math.max(...wrapped.map(c=>c.length))*leading+8;ensure(rowHeight);
    let x=margin;
    wrapped.forEach((cell,i)=>{
     const rating=ratings&&i===1&&!header?cells[i].toLowerCase():null;
     const background=header?navy:rating==="green"?rgb(.17,.59,.36):rating==="yellow"?rgb(.88,.64,.15):rating==="red"?rgb(.77,.26,.23):index%2===0?paper:white;
     pg.drawRectangle({x,y:y-rowHeight,width:colWidths[i],height:rowHeight,color:background,borderColor:lineColor,borderWidth:.35});
     cell.forEach((text,n)=>pg.drawText(text,{x:x+5,y:y-12-n*leading,font:header||i===0?bold:regular,size:rowSize,color:header||rating&&rating!=="unknown"?white:navy}));
     x+=colWidths[i];
    });y-=rowHeight;
   };
   drawRow(headers,0,true);rows.forEach((row,i)=>drawRow(row,i));y-=20;
  }
  function link(label:string,url:string){
   const display=lines(label,bodyWidth,9);ensure(display.length*12+4);
   display.forEach(line=>{
    const length=regular.widthOfTextAtSize(line,9);
    pg.drawText(line,{x:margin,y,font:regular,size:9,color:navy});
    const ref=document.context.register(document.context.obj({
     Type:"Annot",Subtype:"Link",Rect:[margin,y-2,margin+length,y+11],Border:[0,0,0],A:{Type:"Action",S:"URI",URI:PDFString.of(url)},
    }));pg.node.addAnnot(ref);y-=12;
   });y-=3;
  }
  function figure(image:PDFImage|null){
   const maxHeight=360;
   if(image){
    const d=image.scaleToFit(bodyWidth,maxHeight);ensure(d.height+12);
    pg.drawImage(image,{x:margin+(bodyWidth-d.width)/2,y:y-d.height,width:d.width,height:d.height});y-=d.height+14;
   }else{
    ensure(72);pg.drawRectangle({x:margin,y:y-56,width:bodyWidth,height:56,color:paper,borderColor:lineColor,borderWidth:1});
    pg.drawText("Aerial / concept layout evidence remains open",{x:margin+10,y:y-25,font:bold,size:11,color:navy});
    pg.drawText("Upload the reviewed image before using the full report format.",{x:margin+10,y:y-40,font:regular,size:9,color:grey});y-=68;
   }
  }
  return {title,paragraph,logo,banner,table,link,figure};
 }
 const first=page(1);
 if(logoBlack)first.logo(logoBlack);
 first.title("Site - Quick Feasibility Study",18);
 first.paragraph(review.address,bodyWidth-110);
 first.paragraph("Prepared for "+(review.recipient||"Unspecified")+" | Public data as of "+(review.public_data_as_of||"Unspecified"),bodyWidth-110,9);
 if(logoBlack||logoWhite)first.paragraph(assets.draft?"AMH Holdings | Prepared for internal review":"Prepared by Phil Horwitch, AMH Holdings | phorwitch@amh.holdings",bodyWidth-110,9);
 first.banner(assets.draft?"DRAFT | Preliminary decision: "+review.decision.toUpperCase():"Planning decision: "+review.decision.toUpperCase());
 first.paragraph(review.rationale);
 first.title("Scorecard");
 first.table(["Factor","Rating","Review basis"],Object.keys(SCORECARD_FACTORS).map(raw=>{
  const factor=raw as keyof typeof SCORECARD_FACTORS,item=review.scorecard?.find(row=>row.factor===factor);
  return [SCORECARD_FACTORS[factor],item?.rating??"Unknown",item?.reason??"Evidence remains open."];
 }),[112,65,bodyWidth-177],true);
 first.title("Key numbers");
 first.table(["Item","Planning basis"],[["Project technology",assets.technologyLabel||review.technology.replaceAll("_"," ")],["Concept capacity",review.size_basis],
  ["Utility capacity",review.utility_capacity]],[120,bodyWidth-120]);
 if(review.next_steps){first.title("Next steps");first.paragraph(review.next_steps);}

 const second=page(2);
 second.title("Aerial and concept layout",16);
 second.figure(layout);
 if(layout&&assets.layoutEvidence)second.link(assets.layoutEvidence.title+" | Source date "+assets.layoutEvidence.source_date,assets.layoutEvidence.source_url);
 if(layout&&assets.contextEvidence)second.link(assets.contextEvidence.label,assets.contextEvidence.sourceUrl);
 second.title("Layout assumptions");
 second.paragraph(review.layout_note);
 second.title("Site facts");
 second.table(["Item","Reviewed site information"],[["Address",review.address],["Coordinates",review.latitude===null?"Unknown":review.latitude+", "+review.longitude],
  ["Parcel identifiers",review.parcel_ids||"Unknown"]],[120,bodyWidth-120]);

 const third=page(3);
 third.title("Planning details and source references",16);
 third.title("Cost, schedule and risk context");
 third.paragraph(review.planning_note);
 third.paragraph("Order of magnitude only. The developer's pro forma governs. Planning capex excludes major grid upgrades.",bodyWidth,9);
 third.title("Sources");
 review.source_snapshot.forEach((source,index)=>third.link((index+1)+". "+source.title+" / "+source.revision+" / "+source.status+" / "+(source.reviewed_on??"Unreviewed"),source.source_url));
 third.link((assets.draft?"Primary RFP source | ":"Review evidence | Revision ")+review.revision+" | "+review.reviewed_at.slice(0,10),review.review_url);
 if(logoBlack||logoWhite)third.banner("AMH Holdings | Plan your next step with Phil Horwitch | phorwitch@amh.holdings");
 return document.save();
}
