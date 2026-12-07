import { redirect } from "next/navigation";
import { getSession } from "@/server/session";

/** No landing page: signed-in users go to their dashboard, everyone else to sign-in. */
export default async function Home() {
  redirect((await getSession()) ? "/dashboard" : "/sign-in");
}
