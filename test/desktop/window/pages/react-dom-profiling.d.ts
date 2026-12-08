// React's profiling build has no types of its own: it is `react-dom/client` with `Profiler` reporting, as the production build does not.
declare module "react-dom/profiling" {
  export { createRoot } from "react-dom/client";
}
