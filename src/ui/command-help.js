export function getCommandManualHtml() {
  return `
    <button id="playlist-script-command-manual" type="button" class="ncm-sort-script-manual-button" aria-expanded="false">
      <span aria-hidden="true">?</span> 命令行使用帮助
    </button>
    <div id="playlist-script-command-manual-content" class="ncm-sort-script-manual" hidden>
      <div class="ncm-sort-script-manual-title">怎么使用</div>
      <p>在下方的命令输入框中输入一条命令，按 Enter 或点击回车按钮即可执行。执行结果显示在歌曲列表中并保存为草稿；确认写回前，可以撤销、重做、搜索或调整。</p>

      <div class="ncm-sort-script-manual-title">添加歌曲</div>
      <div class="ncm-sort-script-manual-grid">
        <code>song 歌曲ID</code><span>添加一首歌曲</span>
        <code>song 歌曲ID 位置</code><span>添加到指定位置</span>
        <code>album 专辑ID</code><span>读取专辑并添加其中的全部歌曲</span>
        <code>album 专辑ID 位置</code><span>把专辑歌曲添加到指定位置</span>
      </div>

      <div class="ncm-sort-script-manual-title">删除和调整顺序</div>
      <div class="ncm-sort-script-manual-grid">
        <code>remove 位置</code><span>删除指定位置的一首歌曲</span>
        <code>remove 起始位置 结束位置</code><span>删除一段歌曲</span>
        <code>move 起始位置 结束位置 目标位置</code><span>移动一段歌曲；目标为 0 表示移到最前</span>
        <code>swap 位置1 位置2</code><span>交换两首歌曲的位置</span>
        <code>clear</code><span>清空当前编辑结果</span>
        <code>order ID1 ID2 ...</code><span>明确指定当前所有歌曲的顺序，不能新增或遗漏歌曲</span>
      </div>

      <div class="ncm-sort-script-manual-title">排序</div>
      <div class="ncm-sort-script-manual-grid">
        <code>sort title</code><span>按歌曲标题排序（使用标题排序设置）</span>
        <code>sort date [asc|desc]</code><span>按发行日期排序，省略方向时使用当前设置</span>
        <code>sort artist [name|original] [date|nodate]</code><span>按歌手排序，可控制歌手分组和组内日期</span>
        <code>sort heat 指标 [asc|desc]</code><span>按热度排序：popularity、red 或 comments</span>
        <code>sort random</code><span>随机打乱顺序</span>
      </div>
      <p>任何排序命令最后都可以加“起始位置 结束位置”，只排序这一段。例如：<code>sort title 2 10</code>。</p>

      <div class="ncm-sort-script-manual-title">位置怎么计算？</div>
      <ul>
        <li><strong>添加位置</strong>从 0 开始：<code>0</code> 是最前面，<code>1</code> 是第一首歌后面。</li>
        <li><strong>删除、移动、交换和排序</strong>使用从 1 开始的歌曲序号，并且包含起点和终点。</li>
        <li>不写添加位置时，如果预览中主动选中了歌曲，就会插入到选中歌曲后面；没有选中歌曲时添加到末尾。</li>
        <li>不写排序范围时，会对整个歌单排序。</li>
      </ul>

      <div class="ncm-sort-script-manual-title">可以直接试试</div>
      <pre>song 123
album 456 0
sort date desc
sort heat popularity desc 1 20
move 2 5 0
remove 8 10</pre>
      <p class="ncm-sort-script-manual-note">其中的歌曲 ID 和专辑 ID 需要替换成网易云音乐实际的数字 ID。命令只在当前编辑窗口中修改顺序，最后点击“查看写回差异”并确认后才会写回歌单。</p>
    </div>
  `;
}

export function bindCommandManual() {
  const manualButton = document.getElementById('playlist-script-command-manual');
  const manual = document.getElementById('playlist-script-command-manual-content');
  manualButton?.addEventListener('click', () => {
    const isOpen = !manual.hidden;
    manual.hidden = isOpen;
    manualButton.setAttribute('aria-expanded', String(!isOpen));
    manualButton.classList.toggle('is-open', !isOpen);
  });
}
