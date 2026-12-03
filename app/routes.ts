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
    route("feeds", "./routes/feeds.tsx"),
  ]),
] satisfies RouteConfig;
