import { getCollection } from "astro:content";
import type { WorkInfo } from "./agent-markdown";

/** Works in display order. */
export async function loadWorks(): Promise<WorkInfo[]> {
  return (await getCollection("works")).map((w) => w.data).sort((a, b) => a.order - b.order);
}
