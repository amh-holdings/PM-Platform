// Dimensionally explicit, review-only quantity assemblies. No eval or arbitrary formula execution.
export const ASSEMBLY_KINDS=["linear_volume","linear_area","area_volume","count_volume"] as const;
export type AssemblyKind=typeof ASSEMBLY_KINDS[number];
export type AssemblyDefinition={kind:AssemblyKind;widthFt:number|null;depthIn:number|null;lengthFt:number|null;wastePct:number};
export function primaryUnit(kind:AssemblyKind){return kind==="area_volume"?"SF":kind==="count_volume"?"EA":"LF";}
export function outputUnit(kind:AssemblyKind){return kind==="linear_area"?"SF":"CY";}
const positive=(n:number|null)=>n!==null&&Number.isFinite(n)&&n>0&&n<=1e9;
export function validAssembly(d:AssemblyDefinition){
 if(!ASSEMBLY_KINDS.includes(d.kind)||!Number.isFinite(d.wastePct)||d.wastePct<0||d.wastePct>100)return false;
 const width=d.kind==="linear_volume"||d.kind==="linear_area"||d.kind==="count_volume";
 const depth=d.kind!=="linear_area",length=d.kind==="count_volume";
 return (width?positive(d.widthFt):d.widthFt===null)&&(depth?positive(d.depthIn):d.depthIn===null)&&(length?positive(d.lengthFt):d.lengthFt===null);
}
export function calculateAssembly(d:AssemblyDefinition,primary:number,unit:string){
 if(!validAssembly(d)||!positive(primary)||unit.trim().toUpperCase()!==primaryUnit(d.kind)||(d.kind==="count_volume"&&!Number.isInteger(primary)))return null;
 const area=d.kind==="area_volume"?primary:d.kind==="count_volume"?primary*d.widthFt!*d.lengthFt!:primary*d.widthFt!;
 const net=d.kind==="linear_area"?area:area*d.depthIn!/12/27;
 const quantity=net*(1+d.wastePct/100);
 if(!Number.isFinite(quantity)||quantity>1e12)return null;
 return {quantity:Math.round(quantity*10000)/10000,net:Math.round(net*10000)/10000,unit:outputUnit(d.kind)};
}
