# parttime-contract-check

## 兼职合同体检（OfferCheck MVP）

大学生把兼职 / 实习合同、招聘信息（文字或照片）交给系统，按 27 条风险规则逐条比对，输出一份「体检单」式报告：红线 / 高风险 / 注意三级、原文高亮、法律依据、修改建议、可复制谈判话术；并附纠纷模式（证据清单 + 投诉渠道 + 仲裁申请书模板），可打印或存为 PDF。

- 中文界面，纯 Node 内置模块 + 本地 OCR，**不接任何模型 key 或付费 API**。
- 图片识别使用本地 Tesseract（chi_sim + eng），安装后可完全离线运行。
- 合同文本与图片只在内存中处理，**不写数据库、不落盘、不生成临时文件、不打印请求内容**。

## 三种使用方式

| 方式 | 入口 | 需要后端 | 图片识别 | 适用场景 |
| --- | --- | --- | --- | --- |
| Node 本地版 | `npm start` → `http://localhost:3000` | 需要 | 本地离线 OCR | 本机长期使用、批量处理 |
| 静态版（Pages） | `docs/index.html` | **不需要** | 浏览器端 OCR（首次需联网取语言包） | 直接部署到 GitHub Pages 分享 |
| 单文件版 | `dist/parttime-contract-check.html` | **不需要** | 浏览器端 OCR（需联网，失败会明确提示） | 双击打开、发给别人、离线看报告 |

两种静态形态的规则库、匹配引擎、报告与纠纷材料算法与 Node 版**完全同源**（构建时从 `src/` 打包，不复制逻辑），只是把 `/api/*` 换成了浏览器内实现。

## 安装与启动

```bash
cd /workspace
npm install          # 安装 tesseract.js 与中英文语言包，并自动复制语言包到 data/tessdata
node server.js       # 或 npm start
# 打开 http://localhost:3000
```

- 首次 `npm install` 需要联网（下载 OCR 依赖，约 35MB）；之后运行、识别全部离线。
- 若语言包缺失，可单独执行 `npm run setup:ocr` 重新准备。
- 端口：默认 `3000`，可用 `PORT=8080 node server.js` 修改。
- 未安装 OCR 依赖时服务仍可启动，只是图片识别不可用（页面会明确提示），文字粘贴录入完全不受影响。

## 自测

```bash
npm test             # node test/run-tests.js
```

48 项断言，覆盖：规则库结构、3 份文字合同的命中与原文高亮偏移、试用期/通知期动态判断、误报检查、规则边界（否定语境 / 保护性条款 / 合法代扣 / 离职同意）、纠纷材料生成、HTTP 接口、**图片上传到出报告的 OCR 全链路**、空白图片的失败提示、非图片数据拦截、OCR 后文字流程回归。

## 图片识别使用步骤

1. 打开首页，在输入框上方找到虚线框上传区。
2. 把合同照片 / 截图**拖进虚线框**，或点「点选图片」选择文件；支持 jpg / png / webp，可一次多张（最多 6 张）。
3. 系统按**选择顺序**逐张识别，缩略图上依次显示「待识别 → 识别中 → 已识别（字数 / 置信度）」，顶部显示「正在识别第 N / M 张」。
4. 识别出的文字会**自动追加到下方文本框**（多张之间用空行分隔），不会自动出报告。
5. 在文本框里**核对、改错别字、补拍漏掉的条款**，确认无误后再点「开始体检」。
6. 某张识别失败时：缩略图变红并显示「失败」，「重试这张」可单独重试；顶部的失败原因会明确说明（如「没有识别出可用文字，请确认图片是否过暗/过糊，建议正对合同重拍」）。

识别效果参考：正对、光线均匀、文字清晰的合同照片约 1–2 秒 / 张，置信度 85–95；手写体、严重反光、极端倾斜或只拍到边缘的图片可能识别不出字，此时会给出提示而不是静默失败。

## Word 文件（.docx）直接读取

静态版和单文件版的上传区同时支持图片和 Word 文件：拖拽或点选 `.docx`，浏览器在**本地内存里**读取正文，不经过 OCR、不上传、不落盘。

- 解析方式：零依赖读 ZIP 中央目录 → `DecompressionStream('deflate-raw')` 解压 → `DOMParser` 解析 `word/document.xml`，按段落输出文本；表格按行、单元格以 ` | ` 分隔，`w:tab` 转制表符、`w:br` 转换行；`w:del / w:delText`（修订删除的内容）会被过滤，`w:ins`（插入内容）保留；不读取页眉页脚。
- 读完先填进文本框、**不自动扫描**；多文件按选择顺序追加、空行分隔，状态区显示「正在读取第 N/M 个文件」和每个文件的成功字数。
- 明确提示而非静默失败：旧版 `.doc`（按扩展名和 OLE 魔数 `D0CF11E0` 判断）提示「请用 Word / WPS 另存为 .docx」；加密 docx、损坏 ZIP、缺少 `word/document.xml`、正文无文字、超过 20MB 都给出具体原因。
- 隐私不变：文件只在内存中处理，不上传、不落盘、不写库。

## 文件结构

```
/workspace
├── server.js                 # HTTP 服务：静态资源 + /api/*，文本与图片仅内存处理
├── package.json              # 依赖：tesseract.js + 中英文语言包；scripts: start / test / setup:ocr
├── scripts/setup-ocr.js      # 安装后把语言包复制到 data/tessdata（离线可用）
├── data/tessdata/            # chi_sim / eng 语言包（由 npm install 生成）
├── src/
│   ├── rules.js              # 27 条规则：触发词正则、等级、解释、法律依据、建议、话术、证据
│   ├── engine.js             # 匹配引擎：命中、句子扩展、原文偏移、评分分级
│   ├── dispute.js            # 纠纷模式：证据清单、投诉渠道、仲裁申请书模板
│   └── ocr.js                # 本地 OCR：worker 复用、串行识别、文本清洗、超时与降级
├── public/
│   ├── index.html            # 录入（含图片上传）/ 报告 / 纠纷 三个视图
│   ├── styles.css            # 体检单风格 + 上传区 + 打印样式
│   └── app.js                # 前端交互：OCR 进度、缩略图、分析、复制、打印、下载
└── test/
    ├── fixtures/             # 3 份文字合同 + 2 张合同照片 + 1 张空白图
    │   ├── 01-campus-promotion.txt    # 押金 / 服装费 / 迟到罚款 / 离职扣薪 / 肖像永久授权 / 薪资面议
    │   ├── 02-media-intern.txt        # 试用期超长且无薪 / 版权永久归属 / 竞业限制 / 自动续约 / 单方调岗 / 放弃社保
    │   ├── 03-agency-parttime.txt     # 中介费 / 扣身份证 / 体检费 / 压工资 / 工伤自负 / 强制加班 / 高额违约金 / 押金不退
    │   └── images/                    # contract-page-1.png、contract-page-2.png、blank.png
    └── run-tests.js
```

## 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 健康检查，返回规则条数 |
| GET | `/api/samples` | 3 份内置示例合同（演示数据） |
| GET | `/api/ocr/status` | OCR 是否可用、引擎、语言、上限、缺失项 |
| POST | `/api/ocr` | `{ image: "data:image/png;base64,..." }` → `{ text, confidence, chars, ms }`；识别不出字返回 422 `NO_TEXT` |
| POST | `/api/analyze` | `{ text }` → 体检报告（评分、分级、命中明细、原文高亮偏移） |
| POST | `/api/dispute` | `{ text }` → 证据清单、投诉渠道、仲裁申请书模板 |

## 27 条规则

分级统计：红线 8 条 / 高风险 16 条 / 注意 3 条。

押金 / 培训费 / 服装费 / 体检费 / 扣身份证 / 试用期无薪 / 试用期超长 / 薪资模糊或低于标准 / 不签书面协议 / 放弃社保 / 工伤自负 / 迟到罚款 / 离职扣工资 / 竞业限制滥用 / 肖像权永久授权 / 作品版权永久归属 / 自动续约 / 口头承诺 / 中介费抽成不透明 / 强制加班无加班费 / 押金退还苛刻 / 违约金过高 / 单方调岗调薪 / 离职通知期超长 / 扣押工资作保证金 / 按延误失误扣发工资或劳务费 / 离职须经甲方同意。

规则引擎带否定语境识别：`不得扣押证件`、`不得收取押金`、`不得收培训费`、`非全日制可订立口头协议`、中介罚则（`不得请求服务费`）等保护性或法定说明条款不再误报；判断按分句/句子边界进行，`不得收取押金，但乙方需缴纳保证金` 的后半句仍会照常报出。

法律依据只引公开法规：劳动法、劳动合同法及实施条例、工资支付暂行规定、社会保险法、工伤保险条例、民法典、著作权法、劳动争议调解仲裁法等；条文号拿不准的地方在报告中标注「条文号需人工确认」。

## 静态版部署（GitHub Pages）

`docs/` 是一个可以直接托管的纯静态站点：没有任何后端调用，规则匹配、报告生成、纠纷材料全部在浏览器内完成。

首页给出「这是什么 + 四项能力（风险扫描 / 修改建议 / 谈判话术 / 纠纷材料）+ 三步用法」，并提供「先看样例报告」按钮：一键载入内置示例、自动扫描并跳到报告，没有合同也能先看到完整效果。报告页顶部有「风险清单 / 修改建议 / 谈判话术 / 纠纷材料」导航，每条风险的修改建议与话术默认全部展开，并可按区块汇总复制。

纠纷模式里的仲裁申请书是 A4 文档式预览（宋体、正文 16px、行高 1.8），并可直接下载 `.doc` 与 `.docx`：`.docx` 由页面内置的最小 OOXML + ZIP 打包器生成（无任何外部依赖），离线可用；`.doc` 使用 Word 兼容 HTML 头。两者与预览共用同一份段落结构，标题居中、小标题加粗、行距段距与横线空位一致。

### 目录结构

```
docs/
├── index.html                    # 静态版首页（相对路径，可部署在仓库子路径下）
├── .nojekyll                     # 关闭 Jekyll 处理，保证 _ 开头文件与静态资源原样发布
├── parttime-contract-check.html  # 单文件版的下载入口（与 dist/ 完全一致）
├── assets/
│   ├── app.css                   # 由 public/styles.css 复制
│   ├── app.js                    # 由 public/app.js 复制（前端交互，两端共用）
│   ├── site-ui.css               # 静态版 UI 增强样式（能力卡、报告导航、建议/话术区块）
│   ├── site-ui.js                # 静态版 UI 增强逻辑（样例报告、全部展开、汇总区）
│   ├── engine-bundle.js          # 由 src/{rules,engine,dispute}.js 打包，暴露 window.OfferCheck
│   ├── samples.js                # 内置示例合同（来自 test/fixtures）
│   └── local-api.js              # 浏览器内实现 /api/*（接管 window.fetch）
└── vendor/tesseract/             # 自托管 tesseract.min.js + worker.min.js（约 176KB，含 LICENSE）
```

### 本地预览

```bash
cd docs
python3 -m http.server 8080
# 打开 http://localhost:8080/
```

想验证子路径部署（如 `https://<user>.github.io/parttime-contract-check/`），可把 `docs/` 挂到任意带前缀的静态服务器下访问；页面内全部使用相对路径，不依赖域名根目录。

### 开启 Pages

1. 仓库 → **Settings** → **Pages**
2. **Build and deployment** → Source 选 **Deploy from a branch**
3. Branch 选 **main**，目录选 **/docs**，点 **Save**
4. 等 1 分钟左右，访问 `https://<用户名>.github.io/parttime-contract-check/`

### 资源自托管与 CDN 说明

| 资源 | 体积 | 来源 |
| --- | --- | --- |
| `tesseract.min.js` + `worker.min.js` | 约 176 KB | **自托管**在 `docs/vendor/tesseract/` |
| `tesseract-core-simd.wasm.js`（识别内核） | 约 4.7 MB | CDN：`cdn.jsdelivr.net/npm/tesseract.js-core@6.0.0` |
| `chi_sim.traineddata.gz` + `eng.traineddata.gz`（中文 / 英文语言包） | 约 20.2 MB + 10.9 MB | CDN：`cdn.jsdelivr.net/gh/naptha/tessdata@gh-pages/4.0.0` |

语言包与 wasm 内核合计约 36 MB，放进仓库会让克隆和 Pages 发布都很笨重，因此按需求改为 CDN（语言包用的是与 Node 版 `data/tessdata` 同源同版本的 4.0.0 数据）：

- **只在第一次上传图片时才加载**（点「开始体检」或用纯文字功能时完全不联网）；
- 载入后由浏览器缓存，同一会话内不再重复下载；
- 纯文字流程（粘贴 → 体检 → 报告 → 纠纷 → 打印）**全程离线可用**，不依赖任何外部资源；
- 如果网络不可达，页面会明确提示「图片识别引擎加载失败 / 语言包需要联网从 CDN 下载」，文字录入不受影响。

## 单文件版

`dist/parttime-contract-check.html` 把 CSS、JS、27 条规则与示例数据全部内联，**双击即可打开**，不需要服务器、不需要联网（图片识别除外）。约 0.15 MB，远低于 20 MB 上限。

- 文字输入 → 体检 → 三级风险 → 话术复制 → 纠纷材料 → 打印 / 存 PDF，全部可用；
- 图片识别使用 CDN 上的 tesseract.js，加载失败会在上传区给出明确原因（而不是静默失败）；
- `docs/parttime-contract-check.html` 是同一份文件的副本，供 Pages 上直接下载。

### 重新生成静态产物

规则或前端改动后执行：

```bash
npm run build:static
```

会重新生成 `docs/assets/*`、`docs/parttime-contract-check.html` 与 `dist/parttime-contract-check.html`（`docs/index.html`、`docs/assets/local-api.js`、`docs/vendor/` 是手写/自托管资源，不会被覆盖）。

## 已知边界

- 不做最低工资横向对比、账号体系、合同模板库、社区、企业端；不做手写体识别。
- OCR 只支持照片/截图（jpg / png / webp），单张 ≤ 10MB、一次最多 6 张；不做表格结构还原，识别结果是纯文本。
- 大学生勤工助学多数情形不认定为劳动关系（劳部发〔1995〕309 号第 12 条），劳动法条文按「参照适用」理解。
- 规则匹配存在漏判 / 误判，报告不构成法律意见。
- PDF 导出走浏览器打印（Ctrl/Cmd + P → 另存为 PDF），无服务端 PDF 生成。
