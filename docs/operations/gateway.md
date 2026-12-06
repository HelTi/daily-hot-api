# 网关与端口

`docker-compose.yml` 默认只向宿主机 `127.0.0.1` 发布 API、MongoDB 和 Redis 端口。应用没有内置鉴权；公网访问应通过已有的 TLS 网关，并对会写数据或消耗 AI 额度的路由设访问控制。

可在已有的 nginx TLS `server` 块中加入以下规则。把示例中的 `10.0.0.0/8` 改成实际管理网段；若管理端不在该网段，通过 VPN 或网关已有身份验证访问。

```nginx
location /api/briefs/ {
    limit_except GET {
        allow 127.0.0.1;
        allow 10.0.0.0/8;
        deny all;
    }
    proxy_pass http://127.0.0.1:6689;
}

location /api/scheduler/ {
    limit_except GET {
        allow 127.0.0.1;
        allow 10.0.0.0/8;
        deny all;
    }
    proxy_pass http://127.0.0.1:6689;
}

location / {
    proxy_pass http://127.0.0.1:6689;
}
```

特别检查 `POST /api/briefs/generate`、两个简报 `DELETE` 路由、`/api/briefs/scheduler/*` 和 `/api/scheduler/*`。数据库与 Redis 在 Compose 网络内仍可访问；不要把不可信容器加入该网络。若确实需要远程数据库访问，应另行配置数据库认证与受限网络，不要直接改成 `0.0.0.0` 发布端口。

## 自定义简报工作流（公开 Feed 与管理接口）

启用工作流（`WORKFLOWS_ENABLED=true` + `ADMIN_MODE=read|manage`）后会新增两组路由，网关要分开处理（示例假设已在 nginx `http` 块定义 `limit_req_zone $binary_remote_addr zone=feeds:10m rate=10r/s;`，按实际流量调整）：

```nginx
# 公开只读 Feed：无需登录，但建议按 IP 限流，只允许 GET
location ~ ^/api/feeds/ {
    limit_except GET { deny all; }
    limit_req zone=feeds burst=20 nodelay;
    proxy_pass http://127.0.0.1:6689;
}

location /feeds/ {
    proxy_pass http://127.0.0.1:6689;
}

# 工作流管理接口：与 /api/admin 一样只允许同源 + 内网/VPN
location /api/admin/workflows/ {
    allow 127.0.0.1;
    allow 10.0.0.0/8;
    deny all;
    proxy_pass http://127.0.0.1:6689;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
}
```

- `/api/feeds/{slug}/v{major}/{schema,latest,status}` 与 `/feeds`、`/feeds/{slug}` **没有内建鉴权**，任何能访问网关的人都能读已公开期次。应用已给全部公开 Feed 响应（含 `204`/`404`/`503`）加 `Cache-Control: no-store`，网关不要再缓存这些路径；如需限流，建议按 IP 配置 QPS（例如 `limit_req_zone`），并在公开面只放行 `GET` / `HEAD`。
- 不要给公开 Feed 加 Basic Auth 之外的临时鉴权绕行；需要停止公开时使用后台的「撤回期次 / 下架栏目 / 归档栏目」，而不是只在网关上加规则（客户端可能已缓存或直连过）。
- `/api/admin/workflows/*` 的写接口要求会话 + `Origin` + `X-CSRF-Token`，且 `/api/admin/*` 不下发任何 CORS 头，必须与 `/admin/` 一起同源反代；建议和 `/api/admin/` 使用同一套内网/VPN 限制。
- `/feeds` 是服务端渲染的 HTML，公开目录只列出 `reader_and_api` 栏目；`api_only` 栏目直接走 `/api/feeds/*`。如果部署了 CDN，请让 CDN 对 `/api/feeds/*` 尊重源站 `no-store`，或直接绕过 CDN。

## 管理后台入口（仅 manage 模式）

管理后台只支持**同源**访问：浏览器打开 `/admin/`，页面通过 `/api/admin/...` 读写，会话 Cookie 的 `Path` 为 `/api/admin`。网关需要把这两个前缀一起反代到同一个应用实例，并保持浏览器地址不变：

```nginx
location /admin/ {
    proxy_pass http://127.0.0.1:6689;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
}

location /api/admin/ {
    proxy_pass http://127.0.0.1:6689;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
}
```

- `ADMIN_ORIGIN` 必须等于浏览器地址栏里的 Origin，例如经该网关访问 `https://ops.example.com/admin/` 时填 `https://ops.example.com`（不要填内网地址或端口）。
- 不要给 `/api/admin` 下发 `Access-Control-Allow-Origin`：应用有意让管理接口只允许同源，写请求另有 `Origin` 与 `X-CSRF-Token` 两层校验。
- 建议在网关层继续限制 `/admin/` 与 `/api/admin/` 的来源网段（或叠加已有的 VPN / SSO），并保留上面针对生成、删除、调度写接口的限制。
- 登录限流按连接对端地址计（应用未配置 Express `trust proxy`），经过网关时所有客户端共享同一个 10 次/15 分钟窗口。多管理员或密码输错的客户端会一起被限流，必要时在网关层另加登录限流。
- 后台只读取 MongoDB 中的覆盖集，网关不需要为它额外开数据库访问；可访问性验收用 `curl -i https://ops.example.com/ready`。

验证：在宿主机运行 `docker compose ps` 和 `curl http://127.0.0.1:6689/health`；在外部主机检查 27017、6380、6689 均不可直连，并确认网关的受限写入请求被拒绝。启用管理后台后，再从管理网段确认 `/admin/` 可打开、`/api/admin/settings` 未登录返回 401。
