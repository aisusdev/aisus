// `/` opens the cloud. The homepage, the guide and the docs are the site's, at aisus.dev.
import { redirect } from "next/navigation";
import { CLOUD } from "../../lib/paths";

export default function Home() {
  redirect(CLOUD);
}
