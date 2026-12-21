import {rapidEngagement} from "../rapid-context";
import PackageScope from "../package-scope";
export default async function HistoryPage({params}:{params:{id:string}}){
  const {engagement}=await rapidEngagement(params.id);
  return <main className="space-y-5"><header><h1 className="text-3xl font-semibold">History</h1><p className="text-sm text-muted-foreground">Reviewed scope revisions and their retained evidence.</p></header><PackageScope engagement={engagement} mode="history"/></main>;
}
