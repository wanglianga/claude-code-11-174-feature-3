# 补偿核验工作台（浏览器发布版修复）

补偿核验岗打开一批（96 条）虚构访谈会次，逐项查看核验说明并核对资格/到账。
本仓库交付**修复后的前端发布版**（`dist/`）、样例环境服务端（`lab.py`）、
Chromium 实测脚本（`tests/`）与实测记录（`实测记录.md`）。所有数据均为虚构，不接真实付款。

## 修复内容（前端发布版 `dist/`；数据为虚构样例，服务端仅做静态托管与延迟模拟）

附件原始发布版（留存于 `tests/original/` 作对照）存在下列缺陷，修复见 `dist/app.js`、`dist/index.html`：

1. **逐项展示说明时反复做布局**：旧版在批量循环里每追加一张卡片就读一次
   `card.offsetHeight` 并反写 `paddingBottom`，读-写交替触发强制同步布局（96 张 → 97 次 layout）。
   修复后：整批纯计算后分批构建文档片段提交，卡片样式与内容无关、不读任何尺寸；
   实测 390/1020 视口从点击加载到稳定各仅 **4 次** LayoutCount 增量（上限 16）。
2. **退出人员被按未赴约退回**：旧版把 R32（退出、已完成 20 分钟）强制判为 0 元退回。
   修复后按题面口径结算：**完整=100 元；退出=min(100, 有效分钟×2)；未赴约=0（退回）**。
   本批 64 条符合资格、合计应发 **¥5640.00**（R32 退出 20 分钟 = ¥40.00）。
3. **资格与到账解耦**：修复版中**独立核验只决定资格，到账仅由付款回执确认**；
   “到账”类回执才记录回执号（且金额须与已核实金额一致），迟到的“待到账”旧回执
   只读出、不改写已有到账（实测 R31 保持 P-R31）。
4. **未加载先确认**：修复版未加载本批时点击“确认 R31 到账”，核实被拒绝（提示“资格尚未核实”）。
5. **两种视口**：宽屏（≥720px）卡片双列，财务同屏核对多笔收讫；≤719px 单列，按编号逐项阅读
   （另设横向编号索引条，可一键跳到任一编号）。

## 本地启动

```bash
python3 lab.py dist                  # 打印 http://127.0.0.1:<随机端口>，用 Chromium 打开
LAB_PORT=8000 python3 lab.py dist    # 或固定端口 http://127.0.0.1:8000
```

仅依赖 Python 3 标准库（开发用 3.12.10 实测），无需安装任何包。

## Docker 一键启动

```bash
docker compose up --build            # → http://localhost:8000
# 或：docker build -t comp-workbench . && docker run -p 8000:8000 comp-workbench
```

## 本地开发

前端发布版在 `dist/`（无构建步骤，直接编辑刷新即可）。`lab.py` 默认 `127.0.0.1` + 随机端口，
`LAB_PORT` 可覆盖（设置后监听 `0.0.0.0`，供 Docker 使用）；它只做静态托管，并按 `dist/lab.json`
对 `/attendance.json`（185ms）、`/old.json`（120ms）模拟网络延迟，用于复现
“到账确认后旧待到账结果随后到达”的时序。

## 测试账号

本题页面无登录/账号体系，打开即可使用；页面按钮即操作入口：

| 控件 | 作用 |
| --- | --- |
| 加载本批核验 | 拉取 96 条会次，结算资格与应发合计 |
| 确认 R31 到账 | 读取 `/receipt.json`（kind=到账，P-R31，100 元），记录到账 |
| 读取旧回执 | 读取 `/old.json`（kind=待到账，延迟到达），验证不覆盖已有到账 |

## 验证方式（本题）

```bash
node tests/verify.mjs        # 修复版验收：390/1020 视口各拉一批，40 项断言
node tests/repro-orig.mjs    # 对照：复现原始发布版的布局与退回缺陷（97 次布局 / R32 退回）
```

`tests/verify.mjs` 覆盖：未加载时确认 R31 被拒；点击加载到布局稳定的 LayoutCount 增量（≤16）；
首屏完整可见卡片数与明细区 `#notes` 总高度；96 条编号/说明/资格/汇总可读；
R31=100 元符合、R32=40 元符合、R33=退回；确认 R31 回执显示 P-R31；随后读取旧待到账回执后
R31 仍为同一笔到账、R32 仍 40 元待到账、R33 仍退回。

## 两种视口实测结论（`node tests/verify.mjs`，40/40 通过）

| 视口 | 加载到稳定布局次数（≤16） | 首屏完整可见卡片 | 明细区 `#notes` 总高度 |
| --- | --- | --- | --- |
| 390 CSS px | **4 次** | **3 张**（R01–R03） | **25116 px** |
| 1020 CSS px | **4 次** | **6 张**（R01–R06） | **12818 px** |

细节与逐项断言见 `实测记录.md`、`tests/verify-output.txt`、`tests/results.json`。

依赖：Node 22 + Playwright（Chromium）。无全局 Playwright 时
`npm i playwright && npx playwright install chromium`。实测结论见 `实测记录.md`、
`tests/verify-output.txt`、`tests/repro-output.txt`、`tests/results.json`。

## 目录结构

```
lab.py                 样例环境服务端（静态托管 + 延迟；LAB_PORT 可覆盖）
dist/index.html        修复后的发布版页面（宽屏双列 / 窄屏单列）
dist/app.js            修复后的发布版逻辑（批量渲染、资格结算、回执到账）
dist/attendance.json   96 条虚构会次（含不同长度的核验说明）
dist/receipt.json      到账回执（R31 / P-R31 / 100 元）
dist/old.json          迟到的旧待到账回执（R31 / 待到账 / 100 元）
dist/lab.json          延迟配置
tests/verify.mjs       修复版 Chromium 观测脚本（40 项断言，两种视口）
tests/repro-orig.mjs   原始发布版缺陷对照复现脚本
tests/original/        附件原始发布版页面与数据（对照基线）
Dockerfile / docker-compose.yml   一键启动
实测记录.md            Chromium 两种视口的观测记录
```
