---
name: 领克·领地 复刻版
description: 液态玻璃 · 深色 —— 深空石墨底上的环境光晕，玻璃折射，领克红点睛
colors:
  brand: "#e8354e"
  brand-ink: "#ff6b7d"
  brand-press: "#c9203a"
  brand-soft: "rgba(232, 53, 78, 0.14)"
  brand-line: "rgba(232, 53, 78, 0.42)"
  brand-glow: "rgba(230, 0, 45, 0.45)"
  on-brand: "#ffffff"
  page: "#05070c"
  shell: "#0a0e16"
  surface: "rgba(255, 255, 255, 0.055)"
  surface-raised: "rgba(255, 255, 255, 0.085)"
  surface-bright: "rgba(255, 255, 255, 0.13)"
  chrome: "rgba(14, 18, 28, 0.62)"
  sheet: "rgba(18, 23, 34, 0.72)"
  text: "#f2f5fa"
  text-secondary: "rgba(242, 245, 250, 0.74)"
  text-tertiary: "rgba(242, 245, 250, 0.56)"
  glass-line: "rgba(255, 255, 255, 0.09)"
  glass-line-strong: "rgba(255, 255, 255, 0.14)"
typography:
  display:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'HarmonyOS Sans SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif"
    fontSize: "28px"
    fontWeight: 700
    lineHeight: 1.22
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'HarmonyOS Sans SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif"
    fontSize: "24px"
    fontWeight: 700
    lineHeight: 1.4
    letterSpacing: "-0.015em"
  title:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'HarmonyOS Sans SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif"
    fontSize: "15px"
    fontWeight: 700
    lineHeight: 1.45
    letterSpacing: "-0.005em"
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'HarmonyOS Sans SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.6
  reading:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'HarmonyOS Sans SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif"
    fontSize: "16.5px"
    fontWeight: 400
    lineHeight: 1.9
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'HarmonyOS Sans SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif"
    fontSize: "12px"
    fontWeight: 500
    lineHeight: 1.5
rounded:
  sm: "10px"
  md: "14px"
  lg: "20px"
  xl: "28px"
  pill: "999px"
spacing:
  xs: "6px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.brand}"
    textColor: "{colors.on-brand}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    height: "46px"
    padding: "0 22px"
  button-primary-active:
    backgroundColor: "{colors.brand-press}"
  button-ghost:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.text}"
    rounded: "{rounded.pill}"
    height: "46px"
    padding: "0 22px"
  card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.lg}"
    padding: "12px"
  chip:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text-secondary}"
    rounded: "{rounded.pill}"
    padding: "4px 10px"
  field:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.md}"
    height: "54px"
    padding: "0 14px"
  nav-chrome:
    backgroundColor: "{colors.chrome}"
    textColor: "{colors.text}"
    height: "52px"
  sheet:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.text}"
    rounded: "{rounded.lg} {rounded.lg} 0 0"
---

# Design System: 领克·领地 复刻版

## Overview

**Creative North Star: "夜玻璃上的一方红印"（The Red Seal on Night Glass）**

整个界面是一间深夜的玻璃工坊：衬底是近黑的深石墨蓝（`#05070c` → `#0a0e16`），其下永远游移着一层缓慢到几乎察觉不到的冷色环境光晕——蓝、暗红、深蓝三团 radial-gradient，26 秒一个来回。玻璃之下必须有东西可折射，这层光晕就是玻璃存在的理由。所有会滚过内容的面（顶栏、文章导航、回复条、控制台 dock、toast、弹层）是真玻璃：`saturate(180%) blur(26px)` 把身后内容折射提饱和；内容卡片则是磨砂薄膜（白色 5.5%–13% 半透面 + 顶缘镜面高光 + 柔影），不做逐卡模糊，把合成开销留给滚动。

领克红（`#e8354e`）是这个世界里唯一的高饱和色。它只出现在主操作按钮、选中态、指示灯、和正文末尾那颗发光的小红印点上——印章式的点睛，绝不大面积填充（PRODUCT.md 品牌承诺）。深度不靠描边，靠投影与顶缘那道 `inset 0 1px 0 rgba(255,255,255,.06–.12)` 的镜面高光。字体全部走系统无衬线：没有宋体、没有装饰字距，标题靠 700 字重与紧字距（-0.005em ~ -0.02em）立起来。

**Key Characteristics:**
- 深空石墨底 + 常驻环境光晕（全站唯一环境动效）
- 两层玻璃：真模糊的镀铬层（chrome）与不模糊的磨砂薄膜层（surface）
- 领克红唯一高饱和，小面积点睛，正文末尾一方发光红印
- 深度 = 投影 + 顶缘镜面高光，不是边框
- 连续圆角（10/14/20/28）+ 全胶囊控件；系统无衬线，标题靠字重

## Colors

单色相世界：冷石墨底 + 白雾玻璃面，领克红是唯一的声音。

### Primary
- **领克红**（#e8354e）：主操作按钮、选中态文字、AI 星标、正文末尾红印。press 态落到 `#c9203a`，浅底文字用 `#ff6b7d`（brand-ink），弱背景用 brand-soft，描边用 brand-line。
- **红晕**（rgba(230, 0, 45, 0.45)）：只给红印点与 FAB 的 `box-shadow` 辉光用，是红的"发光形态"，不是可填充色。

### Neutral
- **夜底**（#05070c）：桌面衬底，壳外的一切。
- **石墨壳**（#0a0e16）：App 壳底，环境光晕在它之上折射。
- **白雾薄膜**（rgba(255,255,255,.055 / .085 / .13)）：surface → surface-2（抬起）→ surface-3（按下/高亮）。玻璃的"厚度"就是这三档。
- **镀铬面**（rgba(14,18,28,.62)）与**弹层面**（rgba(18,23,34,.72)）：真玻璃的底色，模糊叠加在其上。
- **文字**（#f2f5fa，及 74% / 56% / 48% 透明度阶梯）：正文、次要、三级、占位。
- **玻璃线**（rgba(255,255,255,.09 / .14 / .24)）：分隔线永远白色半透，不是灰线。

### Named Rules
**The One Red Rule.** 领克红是画面里唯一的高饱和色，任何一屏占比 ≤10%。它的稀有就是它的分量；想要强调，先想字重与透明度阶梯，最后才轮到红。

**The Light-Source Rule.** 红色允许发光（brand-glow 辉光），但只允许出现在 ≤8px 的点上（红印、状态灯、FAB）。大面积的红色光晕是缺陷不是氛围。

## Typography

**Display / Body Font:** 系统无衬线栈（-apple-system → PingFang SC → HarmonyOS Sans SC → Microsoft YaHei），全角色同一字体。
**Label/Mono Font:** 无独立字体，label 靠 12px + 500 字重。

**Character:** 冷静的工程感。层级完全由字号 × 字重 × 负字距三轴拉开，不引入第二种字体面孔。

### Hierarchy
- **Display**（700, 28–31px, -0.02em）：登录页大标题，全站仅两处出现。
- **Headline**（700, 22–24px, -0.015em）：页面标题（广场 feed-title）与文章标题。
- **Title**（700, 15–16px, -0.005em）：卡片标题、区块标题、弹层标题。
- **Body**（400, 15px, 1.6）：界面通用文字；**Reading**（400, 16.5px, 1.9）：文章正文专用，行高放宽到近两倍。
- **Label**（500–600, 11–12px）：meta、chip、按钮文字、tab。

### Named Rules
**The Weight-not-Typeface Rule.** 新界面的层级只允许用字重（400/500/600/700）与紧字距表达。恢复宋体、衬线、宽字距装饰都属于上一个世界（宣纸书卷风），本世界不再使用。

## Layout

手机竖屏优先：`.app-shell` 最大 480px 水平居中，桌面下两侧露出 `#05070c` 夜底与壳投影。列表密度：feed-list 左右 14px、卡间距 10px、卡内 padding 12px（封面左置 112×80，order:-1）；文章正文左右 18px、上 24px。间距走 6/8/12/16/24 五档。纵向节奏：固定/吸顶的镀铬条（顶栏、回复条、dock）悬浮在内容之上，内容从玻璃下滚过——这是布局的核心假设，任何新增工具条都按 chrome 处理而不是插入文档流。安全区用 `env(safe-area-inset-*)` 收口。

## Elevation & Depth

混合体系：环境光晕负责"氛围深度"，投影 + 镜面高光负责"层级深度"，backdrop-filter 负责"材质深度"。层级从低到高：page < shell < surface（薄膜卡）< chrome（真玻璃条）< sheet/modal（弹层，`--shadow-pop`）。

### Shadow Vocabulary
- **shell**（`0 0 0 1px rgba(255,255,255,.05), 0 40px 80px rgba(0,0,0,.55)`）：桌面预览时整个壳的悬浮投影。
- **card**（`0 6px 20px rgba(0,0,0,.28)` + 顶缘 `inset 0 1px 0 rgba(255,255,255,.07)`）：磨砂卡片的标准抬升。
- **chrome**（顶 `inset 0 1px 0 rgba(255,255,255,.12)`、底弱光 + `0 10px 30px rgba(0,0,0,.35)`）：真玻璃条，底部朝上的 dock 投影方向翻转。
- **pop**（`0 24px 60px rgba(0,0,0,.55)`）：弹层、toast、sheet。

### Named Rules
**The Mirror Edge Rule.** 每一层抬起的面顶缘必有一道 `inset 0 1px 0` 白色高光（.05–.12 随层级递增），这是玻璃的镜面边。没有高光的"玻璃"在这个世界里是塑料。

**The Refraction Rule.** 用 backdrop-filter 的面必须有东西可折射：环境光晕（body::before）永远不关。老内核不支持模糊时按 9.16 的 @supports 兜底把玻璃变实（chrome → 0.94 不透明、弹层 → #161b28），不允许半透无模糊。

**The Blur-Budget Rule.** 逐卡不做 backdrop-filter，磨砂感由半透面 + 高光 + 影合成；真模糊只留给固定 chrome、弹层和 toast 这少数几层，把合成开销留给滚动。

## Shapes

连续圆角四档 + 胶囊：10px（小件）、14px（输入、封面、内嵌块）、20px（卡片、弹层顶）、28px（壳级大面）。一切可点的小控件（tab、chip、排序、发送）都是 `999px` 胶囊。边框只用玻璃线半透描边做"轻描"，分隔用 1px `var(--line)`；不做硬边框卡片，不做切角。圆形（50%）保留给头像、状态点、红印。

## Components

### Buttons
- **Shape:** 全胶囊（999px），高 46px（登录主按钮 50px）。
- **Primary:** 领克红底白字 + `0 1px 2px rgba(0,0,0,.32)`；press 落 brand-press 并 scale(0.985)；disabled 整钮 opacity .35。
- **Ghost:** surface-2 底 + 玻璃线描边，按下到 surface-3。

### Chips / Tabs
- **Style:** surface 底 + line 描边胶囊，12–13px 文字。
- **State:** 选中态 = brand-soft 底 + brand-line 边 + brand-ink 字（排序 tab），或浮起一颗带内高光的 surface-2 胶囊（页面 tab）。选中永远"抬起"，不靠下划线。

### Cards / Containers
- **Corner Style:** 大圆角（20px）。
- **Background:** surface 薄膜；发布卡/控制台卡同配方。
- **Shadow Strategy:** card 影 + 顶缘镜面高光（见 Elevation）。
- **Border:** 1px 玻璃线，仅 9% 白。
- **Internal Padding:** 12px；按下态 background 升到 surface-2 + scale(0.985)。

### Inputs / Fields
- **Style:** 一颗玻璃胶囊盒（14px 圆角、surface 底、line-2 描边、内顶高光），高 54px；不再是下划线式。
- **Focus:** brand-line 描边 + `0 0 0 3px brand-soft` 红色柔光环。
- **Reply 输入:** 横置胶囊（18px 圆角）自增高，`field-sizing: content`。

### Navigation（Chrome）
- 顶栏/文章导航/回复条/控制台 dock 统一镀铬：chrome 底 + `saturate(180%) blur(26px)` + 镜面上缘 + 大扩散投影。滚动内容从其下穿过。

### 签名组件
- **正文红印**：文章正文末尾 8px 圆点，brand 底 + `0 0 12px brand-glow`，居中——读完即落印，是这个世界里"完成"的仪式。
- **玻璃落定（glass-settle）**：卡片入场 = 模糊 8px 收拢 + 上浮 10px + scale .985，480–560ms `cubic-bezier(0.22,1,0.36,1)`，前四张 20/60/100/140ms 级联。入场动效与材质同源（模糊→清晰即玻璃对焦）。

## Do's and Don'ts

### Do:
- **Do** 让新面先选材质档位：固定工具条走 chrome（真模糊），内容容器走 surface 薄膜，弹层走 sheet + pop 影。
- **Do** 用文字透明度阶梯（.74/.56/.48）和字重拉开层级，红色只留给一次主操作。
- **Do** 每个抬起的面补顶缘内高光（`inset 0 1px 0 rgba(255,255,255,.06–.12)`）。
- **Do** 新列表入场复用 glass-settle 的模糊收拢配方；`prefers-reduced-motion` 下动效全部关停（已有全局兜底）。
- **Do** 正文对比度 ≥4.5:1、次要文字 ≥3:1；触控目标 ≥44px。

### Don't:
- **Don't** 大面积填充领克红或引入第二种高饱和色（品牌承诺 + One Red Rule）。
- **Don't** 恢复宋体/衬线字体或宽字距装饰——上一个"宣纸·墨"世界已整体替换，`public/assets/fonts/*.woff2` 已无引用。
- **Don't** 用灰色实线做边框；分隔线永远是白色半透玻璃线。
- **Don't** 给滚动列表里的每张卡片加 backdrop-filter（Blur-Budget Rule）。
- **Don't** 用 `overflow-x: hidden` 包裹 sticky 头（会杀死吸顶；用 `overflow-x: clip`）。
