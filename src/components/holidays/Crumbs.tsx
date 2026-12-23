import { Link } from "react-router-dom";
import { SITE_URL, type RouteSeo } from "@/lib/holiday-discovery";

export default function Crumbs({ seo }: { seo: RouteSeo }) {
  return <nav aria-label="Breadcrumb"><ol className="sk-crumbs">
    {seo.breadcrumbs.map((c, i) => <li key={c.url}>
      {i < seo.breadcrumbs.length - 1 ? <Link to={c.url.slice(SITE_URL.length)}>{c.name}</Link> : <span aria-current="page">{c.name}</span>}
    </li>)}
  </ol></nav>;
}
