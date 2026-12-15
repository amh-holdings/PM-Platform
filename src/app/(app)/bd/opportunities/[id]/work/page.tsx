import {redirect} from "next/navigation";
export default function LegacyAssignmentsPage({params}:{params:{id:string}}){redirect("/bd/opportunities/"+params.id+"#assignments");}
