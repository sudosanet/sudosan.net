/**
 * Events worker (SPEC §5.8): runs the pure finder off the main thread.
 * Input is structured-cloned (Date survives cloning); output is plain objects.
 */
import { expose } from "comlink";
import { findEvents } from "../events/index";

const api = { findEvents };
export type EventsWorkerApi = typeof api;

expose(api);
