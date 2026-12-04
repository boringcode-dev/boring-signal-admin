import {
  index,
  layout,
  route,
  type RouteConfig,
} from "@react-router/dev/routes";

export default [
  route("login", "./routes/login.tsx"),
  layout("./routes/_authed.tsx", [
    index("./routes/dashboard.tsx"),
    route("sources", "./routes/sources.tsx"),
    route("feeds", "./routes/feeds.tsx"),
    route("items", "./routes/items.tsx"),
    route("digests", "./routes/digests.tsx"),
    route("saved", "./routes/saved.tsx"),
    route("system", "./routes/system.tsx"),
  ]),
] satisfies RouteConfig;
