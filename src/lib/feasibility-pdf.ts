import {PDFDocument, StandardFonts, rgb, PDFString} from "pdf-lib";
import type {FeasibilityReview} from "./feasibility-review";

export async function feasibilityPdf(review:FeasibilityReview):Promise<Uint8Array>{
  const document=await PDFDocument.create();
  const regular=await document.embedFont(StandardFonts.Helvetica);
  const bold=await document.embedFont(StandardFonts.HelveticaBold);
  const ink=rgb(.1,.16,.19), muted=rgb(.3,.37,.4), accent=rgb(.12,.33,.3);
  const width=612,height=792,margin=48,bodyWidth=width-2*margin;
  const size=11,lineHeight=15;
  function lines(input:string,maxWidth=bodyWidth):string[]{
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
  function page(title:string,index:number){
    const pdfPage=document.addPage([width,height]);
    pdfPage.drawRectangle({x:0,y:height-8,width,height:8,color:accent});
    pdfPage.drawText("INTERNAL PLANNING REVIEW",{x:margin,y:height-42,font:bold,size:10,color:accent});
    pdfPage.drawText(title,{x:margin,y:height-78,font:bold,size:23,color:ink});
    pdfPage.drawLine({start:{x:margin,y:height-92},end:{x:width-margin,y:height-92},thickness:.75,color:muted});
    pdfPage.drawText("Interim manual format | Planning assessment only",{x:margin,y:34,font:regular,size:9,color:muted});
    pdfPage.drawText(String(index)+" / 3",{x:width-margin-24,y:34,font:regular,size:9,color:muted});
    let y=height-112;
    function text(value:string,label?:string){
      if(label){pdfPage.drawText(label,{x:margin,y,font:bold,size:12,color:accent});y-=20;}
      for(const line of lines(value)){
        if(y<62)throw new Error("Content exceeds the three-page report. Shorten this review revision before export.");
        pdfPage.drawText(line,{x:margin,y,font:regular,size,color:ink});y-=lineHeight;
      }
      y-=12;
    }
    function link(label:string,url:string){
      if(y<62)throw new Error("Too many source references for the report.");
      const textWidth=regular.widthOfTextAtSize(label,size);
      pdfPage.drawText(label,{x:margin,y,font:regular,size,color:accent});
      const annotation=document.context.obj({
        Type:"Annot",Subtype:"Link",Rect:[margin,y-2,margin+textWidth,y+size+2],Border:[0,0,0],
        A:{Type:"Action",S:"URI",URI:PDFString.of(url)},
      });
      const ref=document.context.register(annotation);
      pdfPage.node.addAnnot(ref);
      y-=24;
    }
    return {text,link};
  }
  const first=page("Feasibility decision",1);
  first.text(review.address,"Site");
  first.text(review.technology.replaceAll("_"," ")+" | "+review.size_basis,"Technology and scale");
  first.text(review.decision.toUpperCase(),"Planning decision");
  first.text(review.rationale,"Decision basis and material constraints");
  first.text("Utility capacity: "+review.utility_capacity+". Confirm with the serving utility. This assessment conveys no authorization.");
  const second=page("Site and layout",2);
  second.text(review.latitude===null?"Coordinates unknown":review.latitude+", "+review.longitude,"Location");
  second.text(review.parcel_ids||"Parcel identification unknown","Parcel identification");
  second.text(review.layout_note,"Conceptual layout");
  second.text("Aerial and layout evidence may be retained in the linked source register. No survey boundary or engineering determination is implied.");
  second.text(review.planning_note,"Planning assumptions");
  const third=page("Evidence and review",3);
  third.text("Revision "+review.revision+" | Reviewed "+review.reviewed_at.slice(0,10));
  review.source_snapshot.forEach((source,index)=>{
    third.text(source.title+" / "+source.revision+" / "+source.status+" / "+(source.reviewed_on??"Unreviewed"));
    third.link("Source "+(index+1),source.source_url);
  });
  third.link("Review evidence",review.review_url);
  return document.save();
}
