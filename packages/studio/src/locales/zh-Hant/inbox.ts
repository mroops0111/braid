export const inbox = {
  filter: {
    all: '全部 {count}',
    clarifications: '待回答 {count}',
    proposals: '待審 {count}',
  },
  emptyTitle: '沒有待處理的事',
  emptyDescription: '執行時需要你釐清的事，以及待審查的提案，會出現在這裡。',
  kind: { running: '執行中' },
  view: { question: '問題', change: '改動', reasoning: '依據' },
  reasoning: '執行依據',
  reasoningNoBlocks: '這次執行沒有留下依據區塊。以下是它最後的總結，完整過程在「執行紀錄」。',
  reasoningLoading: '正在讀取執行紀錄…',
  group: {
    clarifications: '{count} 則釐清',
  },
  moreRegions: '+{count}',
  questionIndex: '第 {index} 題',
  answeredWaiting: '已回答 {count} 題，等待讀取它們的步驟執行。',
  untitled: '沒有說明',
  showingAll: '顯示全部',
  mineOnly: '僅顯示我的',
  showingAllTooltip: '顯示所有成員待處理的項目',
  mineOnlyTooltip: '僅顯示你自己的，以及系統提出的',
  bySystem: '系統',
}

export default inbox
