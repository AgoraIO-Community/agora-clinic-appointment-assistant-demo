# Agora 诊所预约助手演示

[English](README.md) | [简体中文](README.zh-CN.md) | [日本語](README.ja.md)

> **Conversational AI v3：** 此分支通过 `agora-agents` 3 使用 Agora Conversational AI v3 API。之前的 v2 Engine 版本保留在 [`v2` 分支](https://github.com/AgoraIO-Community/agora-clinic-appointment-assistant-demo/tree/v2)。

本文仅翻译文档；应用界面和语音对话仍使用英语。请使用下方英文示例试说，中文仅供理解。

基于 Agora 和 Next.js 的诊所前台语音 AI 演示。了解虚构诊所、讨论期望就诊时间，并整理需要向诊所工作人员确认的问题。

**[在线体验 →](https://agora-clinic-appointment-assistant.vercel.app/?utm_source=github&utm_medium=referral&utm_campaign=recipes_top10&utm_content=readme_live_demo_v1)**

**[在 Agora Recipes 探索更多语音 AI 演示 →](https://recipes.agora.io/topics/popular-use-cases?utm_source=github&utm_medium=referral&utm_campaign=recipes_top10&utm_content=readme_topics_v1#recipes)**

[![Agora](https://img.shields.io/badge/Voice_AI-Agora-099DFD)](https://www.agora.io/en/products/conversational-ai-engine/)
[![Next.js](https://img.shields.io/badge/Next.js-black?logo=nextdotjs&logoColor=white)](https://nextjs.org/docs)
[![MIT License](https://img.shields.io/badge/License-MIT-green)](LICENSE)

[功能](#features) · [技术栈](#tech-stack) · [本地运行](#run-locally) · [部署](#deployment) · [使用流程](#how-it-works) · [定制](#customize) · [常见问题](#faq) · [更多](#more)

<a id="what-you-can-do"></a>

<a id="features"></a>

## 功能

- **诊所信息：** 询问预设营业时间、位置、专科和交通。
- **演示预约：** 确认挂号类型后，说出具体开始时间或点选时段，再确认预约详情。语音确认有歧义时，可以在预约卡片上确认。邮箱验证后若查不到预约，可以在本次通话中重新预约。
- **就诊准备：** 询问联系真实诊所前需要准备的信息与问题。
- **预约流程：** 通过服务端工具预约、查询、改期和取消。语音取消时请说 “Please cancel my appointment” 并指明具体预约。服务端核对请求后才会询问是否确认取消。使用专用 Cal.com 演示日历。
- **修改预约信息**　用语音或点击 **Edit details** 可同时修改时间、科室、初复诊和备注。改期时请说明原预约和新的波士顿当地日期、时间。修正患者姓名和验证新邮箱均在页面完成。核对后确认一次，或点 **Keep original** 放弃修改。仅改时间使用 Cal.com 改期。修改已确认预约的其他信息需要创建替代预约，可能发出新邀请和取消通知。系统核实新预约已获接受后才取消原预约。结果不确定时先点 **Check result** 核对。
- **提供给接诊方的预约说明：** 可选择简要说明预约原因。Agent 会复述确认，服务端将就诊类型和原因写入 Cal.com 预约备注，并在预约卡片显示原因。
- **再次来电：** 通过邮件短码验证后查找自己的预约，无需记住预约编号。
- **预约小结：** 在对话中查看服务端确认的状态和可约时段。预约由 Cal.com 保存，浏览器不会创建第二个日历事件。
- **语音与转写：** 通过音频和文字跟随前台问答。
- **意见反馈：** 通话结束后告诉我们体验如何、你想做什么。如果这不是你的场景，点击开始按钮下方的 **Don't see your use case?**。自托管时，在 `lib/submit-feedback.ts` 中配置提交方式即可收集反馈。

<a id="tech-stack"></a>

## 技术栈

- **前端：**  Next.js、React、TypeScript。
- **语音 AI：**  Agora Conversational AI、Agents SDK、RTC、RTM。
- **模型：**  Deepgram STT、OpenAI LLM、MiniMax TTS。

<a id="quick-start"></a>

<a id="run-it"></a>

<a id="try-it"></a>

<a id="conversation"></a>

## 快速开始

<a id="run-locally"></a>

### 使用 npm 创建项目

使用 Node.js 24 创建完整、可编辑的项目：

```bash
npx agora-clinic-appointment-assistant-demo@latest my-app
cd my-app
```

然后按照下方步骤安装依赖并配置凭据。目标目录必须不存在或为空；生成器不会安装依赖或配置凭据。`@latest` 使用 npm 最新已发布版本，可能与仓库不同。维护者请参阅 [npm 发布与 Vercel 自动化说明（英文）](https://github.com/AgoraIO-Community/agora-clinic-appointment-assistant-demo/blob/main/docs/npm-release.md)。

### 本地运行

需要 Node.js 24、pnpm 9.15.9，以及已启用 Conversational AI 的 [Agora 项目](https://console.agora.io/)。

**1. 安装与配置**

克隆或下载本仓库，然后在仓库目录中打开终端。

```bash
pnpm install --frozen-lockfile

if [ ! -f .env.local ]; then
  cp env.local.example .env.local
fi
```

在 [Agora Console](https://console.agora.io/) 创建或选择项目。打开 **Manage credentials**，将 **App ID** 和 **Primary certificate** 复制到 `.env.local`（[操作说明](https://docs.agora.io/en/introduction/console-setup)）：

```dotenv
NEXT_PUBLIC_AGORA_APP_ID=your_agora_app_id
NEXT_AGORA_APP_CERTIFICATE=your_agora_app_certificate
```

默认语音和语言模型无需单独配置 API Key。App Certificate 仅限服务端使用，请保存在 `.env.local`，不要暴露在浏览器代码中。配置模板见 [env.local.example](env.local.example)。启动前请完成下方 Cal.com 配置，填写必需的 `CAL_API_KEY` 和 `CAL_EVENT_TYPE_ID`；应用不会回退到模拟日历。

**2. 启动应用**

```bash
pnpm run doctor
pnpm run dev
```

打开 [http://localhost:3000](http://localhost:3000)，选择 **Talk to clinic reception** 并允许使用麦克风。需要时可请助手总结对话，点击挂断按钮（**End session**）结束。

每次会话满 10 分钟自动结束，点击 Start again 可重新开始。

### 配置 Cal.com 日历

本示例使用 Cal.com 作为唯一日历服务。请配置自己的 [Cal.com 个人账户](https://cal.com/pricing)，连接 Google Calendar 或 Outlook。免费个人方案适合单个日历所有者；团队排班需另行确认方案要求。

1. 创建专用演示日历，以及 **30 分钟、单人预约类型**。使用虚构诊所地点和 **America/New_York** 可约时间设置。本示例的一个预约类型代表一名医生；Adult care/Pediatrics 和就诊类型只是登记分类，不是独立的真实日历。
2. 将预约保存位置和冲突检查范围设为演示日历，与个人及工作预约分开。
   保持默认预约字段 `notes` 启用。服务端通过 `bookingFieldsResponses.notes` 发送可读的就诊摘要，并使用结构化元数据保留预约卡片的登记分类。预约原因由来电者提供，为可选项，最多 240 个字符，改期时保留。请使用虚构示例，不要填写病史或完整通话记录。
3. 按 [Cal.com 身份验证说明](https://cal.com/docs/api-reference/v2/introduction)创建服务端 API 密钥，取得预约类型 ID，在 git 忽略的 `.env.local` 中设置：

```dotenv
CAL_API_KEY=your_private_cal_api_key
CAL_EVENT_TYPE_ID=your_event_type_id
AGENT_TOOL_SERVER_URL=https://your-public-demo-origin.example
```

Agora 必须能通过该公开 HTTPS 地址访问 `/api/clinic`；浏览器能打开 localhost 不等于工具回调可达。托管多实例环境还需 `REDIS_URL` 共享会话与验证限制。不要将密钥放入 `NEXT_PUBLIC_*` 变量。

本地测试时，用 `pnpm run dev` 在 3000 端口启动应用，并在另一个终端使用已登录的 ngrok 执行 `ngrok http 3000`。将 ngrok 显示的 HTTPS 源地址（例如 `https://your-demo.ngrok-free.app`）填入 `.env.local` 的 `AGENT_TOOL_SERVER_URL`；不要添加 `/api/clinic`，工具构建器会自动添加。修改后重启应用并开始新的通话，因为已有 Agent 会保留启动时注册的回调地址。通话期间保持 ngrok 运行。回调使用每次通话的签名 Bearer 令牌，不要在 URL 中放入凭据。通过 HTTPS 格式验证并不代表已验证公网可达性。

工具定义在 `lib/agent-tools.ts`，并与 `enable_tools` 一起作为 Agent 启动配置传给 Agora。Agora 按 HTTP 绑定调用本应用的处理程序。当前 LLM 使用配置好的 OpenAI 提供商；本示例没有自行托管自定义 LLM 代理或 `/chat/completions` 工具执行循环。

服务端推送 UI 更新还需 `AGORA_CUSTOMER_ID` 和 `AGORA_CUSTOMER_SECRET`，它们是 Agora REST 凭据，与 App Certificate 不同。未配置时，助手开始说话或聆听时会触发刷新，也可点击 **Refresh** 手动刷新。配置 RTM 后，工具提交结果触发通知，浏览器读取已授权快照；重连和刷新可恢复遗漏的更新，不进行定时轮询。

开始前输入示例姓名和自己能访问的邮箱。预约会创建真实演示日历事件，也可能发送预约邮件。再次来电时，请求 Cal.com 原生邮件验证码，在浏览器表单输入后，再让 Agent 查询、改期或取消。验证码不进入模型上下文；再次查询覆盖未来及待确认预约，不包含完整的历史或已取消记录；查询仅限已验证邮箱及所配置的预约类型。姓名、邮箱地址或预约编号本身不能授权访问他人预约。验证码可能在 Cal.com 的 15 分钟窗口内重复；若已在另一次通话使用，请回到原通话或等待 15 分钟后重试。邮箱验证仅证明能访问联系邮箱，并非患者身份核验；无法访问邮箱时请联系前台，不要绕过验证。

`AGENT_TOOL_SERVER_URL` 是服务端运行时配置，指定 **Agora → 工具服务器** 的请求地址。本地和部署环境都使用这个准确的变量名。为空或未设置时禁用语音工具；非空但格式无效的源地址会报配置错误。

默认由同一个 Next.js 后端提供 `/api/generate-agora-token`、`/api/invite-agent`、`/api/stop-conversation` 和诊所工具。浏览器通过 Next.js 启停 Agent，Agora 调用指定工具服务器的 `/api/clinic` 并接收结构化结果。`DEMO_STATEFUL_API_ORIGIN` 是另一个可选配置，在前端构建时指定 **前端 → 整个应用后端** 的转发地址，默认留空。独立前端方案仍将启停与工具请求发往同一后端；启动时会在那里初始化联系人、频道和会话状态，因此只改工具 URL 并不能形成独立工具服务。将来拆分需要明确的会话初始化及状态共享协议。


<a id="deployment"></a>

<a id="deploy-single-instance"></a>

### 部署单台服务器，无需 Redis

本演示可以部署为 **一个常驻 Node 进程或一个 Docker 容器**。保持 `REDIS_URL` 和 `DEMO_STATEFUL_API_ORIGIN` 为空。部署后使用与本地相同的内存存储，真实预约由 Cal.com 保存，无需 Redis 账户。

使用 Node.js 24 和 pnpm 9.15.9，参考 `env.local.example` 配置 `.env.local`，不要覆盖已有凭据。将 `AGENT_TOOL_SERVER_URL` 设为服务器的公开 HTTPS 源地址（不含 `/api/clinic`），需要时添加上文的 Cal.com 和 RTM 凭据。

```bash
pnpm install --frozen-lockfile
pnpm run build
cp -R public .next/standalone/
cp -R .next/static .next/standalone/.next/
NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 \
  node --env-file=.env.local .next/standalone/server.js
```

也可使用现有 Dockerfile，它只启动一个 `node server.js` 进程。构建时只传公开 App ID；`.env.local` 不进入镜像，仅在运行时提供环境变量。

```bash
export NEXT_PUBLIC_AGORA_APP_ID=your_public_app_id
docker build --build-arg NEXT_PUBLIC_AGORA_APP_ID -t clinic-demo .
docker run --name clinic-demo --env-file .env.local \
  -p 127.0.0.1:3000:3000 clinic-demo
```

使用同主机的 HTTPS 反向代理转发至 3000 端口，或使用容器平台的 HTTPS 入口。保持 **一个副本、一个 Node 工作进程**：不要启用 PM2 cluster、自动扩容，也不要在部署时同时运行新旧副本。可以自动重启这个单进程，但会出现下述状态丢失。浏览器 API 与 Agora 工具回调必须到达同一个进程；仅有浏览器粘性会话并不够。一个服务地址不代表一个进程，请检查平台的副本和进程配置。

启动后检查页面与不含秘密信息的配置响应：

```bash
curl --fail http://127.0.0.1:3000/ --output /dev/null
curl --fail http://127.0.0.1:3000/api/clinic/config
```

配置回调后，`bookingEnabled` 应为 `true`。这仅验证 HTTP/配置就绪；公开回调可达性、真实语音和服务操作需要另外通过 HTTPS 验证。没有专用健康检查端点。

**重启行为：** 重启或重新部署会清空通话状态、验证授权/尝试次数/已用验证码记录和重试记录。真实 Cal.com 预约仍然存在。计划重启前结束通话，之后开启新通话并重新验证邮箱以查找已有预约。如果写操作中断，请先确认服务端的实际结果，再决定重试；不能假设进程丢失后仍保留防重复操作或验证码重放保护。

**可选的独立前端：** 在 Vercel 等平台的 Next.js 前端构建时设置 `DEMO_STATEFUL_API_ORIGIN=https://your-backend.example`，把 token/start/stop 以及 `/api/clinic`、`/api/clinic/config`、`/api/clinic/identity` 转发到这个单后端。后端的 `AGENT_TOOL_SERVER_URL` 指向同一个后端源地址，服务密钥仅放在后端，两边构建使用相同的公开 App ID。这依赖 Next.js 转发功能，不是静态导出。后端的 `DEMO_STATEFUL_API_ORIGIN` 保持为空。前端可扩容，但所有有状态请求必须到达同一后端。

<a id="deploy-to-vercel"></a>

### 部署到 Vercel

如果诊所 API 本身运行在 Vercel，需要设置 `REDIS_URL` 共享状态；一次部署不保证只有一个常驻 API 进程。也可以仅把前端放在这里，转发到上文的单实例后端。

[![部署到 Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FAgoraIO-Community%2Fagora-clinic-appointment-assistant-demo&env=NEXT_PUBLIC_AGORA_APP_ID%2CNEXT_AGORA_APP_CERTIFICATE&envDescription=Agora%20App%20ID%20and%20App%20Certificate%20from%20Agora%20Console.%20Enable%20Conversational%20AI%20for%20the%20project.&envLink=https%3A%2F%2Fdocs.agora.io%2Fen%2Fintroduction%2Fconsole-setup&project-name=agora-clinic-appointment-assistant-demo&repository-name=agora-clinic-appointment-assistant-demo)

1. 点击按钮，将本仓库克隆到你的 Git 账户并导入 Vercel。
2. 选择 **Next.js** 和 Node.js 24。
3. 在 **Environment Variables** 中填写 `NEXT_PUBLIC_AGORA_APP_ID` 和 `NEXT_AGORA_APP_CERTIFICATE`。如果诊所 API 也在这里运行，还需设置 `REDIS_URL` 和 `AGENT_TOOL_SERVER_URL`，以及上文所需的 Cal.com/RTM 凭据，然后部署。

Community 官方演示站通过 GitHub Actions 在验证通过后部署生产环境。仅修改 README 或文档不会部署；`main` 上的应用、静态资源、依赖和构建配置变更会触发部署。凭据、路径过滤和手动部署详见[维护者部署说明（英文）](https://github.com/AgoraIO-Community/agora-clinic-appointment-assistant-demo/blob/main/docs/npm-release.md#production-website-deployment-with-github-actions)。生产部署 workflow 仅在 Community 仓库运行。

<a id="how-it-works"></a>

## 使用流程

1. **开始对话：** 选择 **Talk to clinic reception** 并允许使用麦克风。
2. **说明需求：** 询问诊所服务或描述常规就诊偏好。
3. **选择并确认：** Agent 调用可约时间和预约工具，服务端验证请求并执行 Cal.com 操作。
4. **查看或更改：** 模型收到结构化结果，UI 显示同一预约状态。查询已有 Cal.com 预约前需先验证邮箱。

### 架构

```mermaid
flowchart TB
  Browser[浏览器语音工作区] <-->|RTC 音频| Agent[Agora 语音 AI Agent]
  Agent -->|RTM 转写和事件| Browser
  Browser -->|启动和停止请求| Server[Next.js 服务端]
  Server -->|RTC 和 RTM token| Browser
  Server -->|启动和停止| Agent
  Reference[内置场景参考资料] -->|提示词上下文| Server
  Agent -->|预约工具调用| Server
  Server -->|已验证操作| Calendar[Cal.com API]
  Calendar -->|结构化结果| Server
  Server -->|工具结果| Agent
  Server -->|RTM 更新通知| Browser
  Browser -->|已授权快照| Server
```

Next.js 签发浏览器 token，并在启动 Agora Agent 时提供场景指令。诊所 API 通过 Cal.com 查询可约时间并执行预约操作。单个 Node 进程使用内存；多个 API 进程或 Vercel 需要配置 REDIS_URL 共享通话状态、操作重试记录和验证限制。工具结果返回模型后，RTM 通知浏览器读取已授权快照。配置 AGENT_TOOL_SERVER_URL 为应用公开 HTTPS 地址即可启用语音预约。详见 [ARCHITECTURE.md](ARCHITECTURE.md)。

<a id="faq-and-limitations"></a>

<a id="faq"></a>

## 常见问题

### 需要接入诊所系统才能体验吗？

无需接入电子病历或诊所系统，但需要配置 Cal.com 账户和专用演示日历。诊所信息是虚构的，预约会创建真实日历事件。缺少 Cal.com 配置时会显示不可用状态，不会使用模拟时段。

### 可以问助手什么？

可询问诊所服务、就诊准备或如何表达预约需求。例如：“I would prefer a morning visit. What should I prepare before contacting the clinic?”（意为“我想上午就诊，联系诊所前需要准备什么？”）练习请使用虚构信息，无需患者标识或病历。

### 为什么仍然需要联系诊所？

诊所为虚构场景，不提供医疗服务。Agent 可预约、查询、改期和取消演示预约。通过验证预约邮箱查找已有预约，无需编号。姓名、邮箱或编号本身不能授权查看他人的预约。实际就诊请直接联系真实诊所。

### 可以咨询症状吗？

助手可讨论常规前台事务和就诊准备，但不会诊断、开药或解读检查。如遇紧急情况，请联系 911 或当地急救服务；演示无法派遣救援。

### 为什么无法启动语音会话？

检查浏览器麦克风权限、输入设备、Agora App ID、App Certificate 和 Conversational AI 权限。请使用 localhost 或 HTTPS。运行 `pnpm run doctor` 检查本地配置，再按页面错误提示重试。

### 可以保存对话副本吗？

可以。在 Inspector 中选择 **Export session evidence**，将当前或最近一次通话下载为 JSON。请在开始新通话或刷新页面前导出。

<a id="customize"></a>

### 如何让演示更贴近真实业务？

可先配置上面的 Cal.com 适配器，或替换为自己的预约服务，同时保留所有权验证与结构化工具结果。通过 [RAG](https://docs.agora.io/en/ai/build/custom-model-integration/custom-llm)、[工具调用](https://docs.agora.io/en/ai/build/tools/custom-tools)或 [MCP](https://docs.agora.io/en/ai/build/tools/mcp-tools) 连接自己的知识库和业务服务。 添加工具时，在 [Agent 配置](app/api/invite-agent/route.ts)中将 `advancedFeatures.enable_tools` 设为 `true`。

### 如何适配自己的场景？

按你的场景定制 Agent 提示词、业务工具和界面。

## 许可与来源

采用 [MIT License](LICENSE)。请保留[第三方声明](THIRD_PARTY_NOTICES.md)。

<a id="more"></a>

## 更多

- **[Recipes](https://recipes.agora.io/)：** 探索更多 Agora 演示与集成。
- **[Docs](https://docs.agora.io/en/ai)：** 学习构建和扩展语音 Agent。
- **[Console](https://console.agora.io/)：** 创建项目，管理凭据和用量。

## 预约工作区与实时字幕

主界面展示服务端返回的日期和时段、暂选时间以及包含就诊信息的已确认预约。点击时间只会选择经过服务端校验的当前时段；Agent 仍需复述信息并取得确认后才能预约。可以用自己的话明确同意，也可以核对摘要后点击 **Confirm appointment**。附带条件的答复不会提交预约。确认前改口更换时间或就诊资料，原确认立即失效。即使查号需要重试，也要核对并确认新方案。明确拒绝后，系统会清除暂选时段并关闭确认卡片。重新选择时段即可再次核对预约。转录实时显示双方发言，通话结束后仍可回看。向上滚动可阅读前文，点击 **Scroll to end** 可继续跟随新文字。Agent 概括真实可约时间范围并给出少量示例，不会朗读整个时段列表。

大屏上，接待机器人和实时字幕位于预约面板左侧。手机上，通话控件位于字幕下方。可切换周/月视图，选择日期后每页查看六个时段。圆点仅表示服务端已返回的空位；未查询日期会发起查询请求。暂选确认和已预约回执依次替换日历，不叠加卡片。字幕通过 **You** / **AI receptionist** 标签、图标和不同强调色区分说话者。进入选时步骤才显示日历。验证码发出后，页面自动显示输入框。较小屏幕或放大文字时允许滚动。
