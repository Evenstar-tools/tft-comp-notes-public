# 云顶笔记 · 作者使用说明

手写攻略

打开 https://admin.tftnotes.com/ ，复制个人 TXT 里单独一行的口令。进入「我的稿件」，新建攻略，摆好棋盘，写正文。点「保存草稿」只有你能看。核对后点「预览与发布」→「确认发布」，玩家就能看到。

用 AI 写

电脑需要 Node.js 22.13 或更高版本，以及能在本机运行命令的 AI。解压工具包，把个人 TXT 放在包外。给 AI 工具文件夹和 TXT 的路径，再告诉它想写哪套阵容。

可以直接说「按工具包里的《给 AI 看.md》操作。先核对我的署名，再按我说的阵容、站位和打法写攻略。只存草稿，等我看完再发。」

改旧稿时说清攻略名和要改的地方。你随时可以在「我的稿件」里接着改。只能改自己的稿，首页由站主管理。

口令相当于密码。只给工具传文件路径，别把内容发到聊天框。泄露或丢失请找站主换口令。

## 给 AI 看

在工具包目录运行。个人 TXT 始终放在仓库和共享目录外。将下列命令里的“作者.txt”替换为作者指定的本地路径，包含空格时保留引号。只把路径传给工具，不要打开、打印、上传或复述口令。不要索取站主口令。管理操作只连接 https://admin.tftnotes.com/ 。

### 先核对身份

```sh
node guide-author.mjs whoami --code-file "作者.txt"
node guide-author.mjs list --code-file "作者.txt"
```

核对 authorName 和要改的攻略。重名时请作者选定，不能凭相似标题猜。list 里已有的稿子走「改稿」，不要重复创建。

### 新建攻略

先读「查数和起稿.md」。核对作者提供的完整名单、站位、装备和运营。把名单和完整输入按包内的 JSON 示例另存，只用本次作者自己的资料建稿。以下文件名是示例，每次输出用新文件。

```sh
node guide-draft.mjs --research 名单.json
node guide-draft.mjs 口述整理.json --out 草稿.json --preview 核对单.md
node guide-author.mjs create 草稿.json --code-file "作者.txt"
```

前两条默认在本机查数起稿。只有作者同意查询公开数据时才加 --online。区分缺数据和零场，不挪用相似盘战绩。作者只要本地预览时，到第二条为止。要求存到后台时才运行第三条，返回的 id 是稿件编号，revision 是草稿版本号，首次为 0。统计和玩家案例留在本机，不随草稿提交。

### 改稿

```sh
node guide-author.mjs get 稿件编号 --out 编辑.json --code-file "作者.txt"
node guide-author.mjs save 编辑.json --code-file "作者.txt"
```

稿件编号用 list 或 create 返回的完整 id。先导出再编辑，只改 layout。棋盘在 pieces，保留每个棋子的 instanceId 和原人口。本盘说明在 notes。copy 中 p_title 是标题，p_board 是盘名，p_open 是开局与转阵，p_play 是运营，p_alt 是换人建议。必备装备和佩戴者在 conditions。不要改稿件编号和版本信息。

save 只存私稿。每次保存后再用 get 导出新文件核对。遇到版本冲突，回管理站看两版，别覆盖新改动。网络中断时先用 list、get 查结果，别重复提交。

### 只有作者明确同意才发布

让作者核对标题、棋盘、装备和正文。补齐「本盘说明」和「开局与转阵」。获得本次确认后，用刚核对过的 id、revision 和完整标题发布。版本号取 revision，不要用 publicVersion。若内容又变了，请作者重新确认。

```sh
node guide-author.mjs publish 稿件编号 --revision 版本号 --confirm "完整标题" --code-file "作者.txt"
```

只有返回 published 为真且 hasDraft 为假，才说明该版已公开。再到「我的稿件」点「查看已发布版」核对。若发现站主有未发布的改动，等站主处理。
