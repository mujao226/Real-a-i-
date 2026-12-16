type Schema = { type: "object"; properties: Record<string, unknown>; required?: string[]; additionalProperties?: boolean };
const str = (description: string) => ({ type: "string", description });
const int = (description: string) => ({ type: "integer", description });

export const TOOL_DEFINITIONS: Array<{ name: string; description: string; input_schema: Schema }> = [
  { name: "update_plan", description: "Создать или обновить план задачи: список подзадач со статусами. Вызови в начале (после изучения проекта) и обновляй по мере прогресса.",
    input_schema: { type: "object", properties: { tasks: { type: "array", items: { type: "object", properties: { id: str("короткий id"), title: str("что сделать"), status: { type: "string", enum: ["pending", "in_progress", "done", "blocked"] } }, required: ["id", "title", "status"] } } }, required: ["tasks"] } },
  { name: "list_files", description: "Список файлов проекта (без node_modules/.git/.next). Для больших проектов указывай подкаталог.",
    input_schema: { type: "object", properties: { path: str("подкаталог, по умолчанию корень"), max: int("максимум файлов, по умолчанию 300") } } },
  { name: "read_file", description: "Прочитать файл. Для больших файлов используй start_line/end_line.",
    input_schema: { type: "object", properties: { path: str("путь"), start_line: int("первая строка (с 1)"), end_line: int("последняя строка") }, required: ["path"] } },
  { name: "search_code", description: "Поиск текста по файлам проекта (grep, фиксированная строка). Возвращает файл:строка:текст.",
    input_schema: { type: "object", properties: { query: str("искомая строка"), path: str("подкаталог"), max: int("максимум совпадений, по умолчанию 100") }, required: ["query"] } },
  { name: "write_file", description: "Создать или полностью перезаписать файл. Для небольших правок существующих файлов используй edit_file.",
    input_schema: { type: "object", properties: { path: str("путь"), content: str("содержимое") }, required: ["path", "content"] } },
  { name: "edit_file", description: "Заменить точный фрагмент в существующем файле. old_string должен встречаться ровно один раз (или replace_all=true).",
    input_schema: { type: "object", properties: { path: str("путь"), old_string: str("заменяемый фрагмент"), new_string: str("новый фрагмент"), replace_all: { type: "boolean" } }, required: ["path", "old_string", "new_string"] } },
  { name: "delete_file", description: "Удалить файл. Если на него ссылаются другие файлы или он критичен, удаление будет отклонено с перечнем последствий; повтори с force=true только осознанно.",
    input_schema: { type: "object", properties: { path: str("путь"), force: { type: "boolean" } }, required: ["path"] } },
  { name: "run_command", description: "Выполнить shell-команду в каталоге проекта (установка зависимостей, сборка, тесты, линтер). Не запускай здесь долгоживущие серверы — для этого start_preview. Результат содержит код выхода и разобранные ошибки.",
    input_schema: { type: "object", properties: { command: str("команда"), timeout_seconds: int("таймаут, по умолчанию 90") }, required: ["command"] } },
  { name: "start_preview", description: "Запустить dev-сервер в фоне, дождаться ответа на порту и вернуть статус и хвост лога. После этого preview доступен пользователю.",
    input_schema: { type: "object", properties: { command: str("команда, по умолчанию 'npm run dev'"), port: int("порт, по умолчанию 3000") } } },
  { name: "read_dev_log", description: "Последние строки лога dev-сервера (ошибки компиляции и рантайма).",
    input_schema: { type: "object", properties: { lines: int("сколько строк, по умолчанию 80") } } },
  { name: "finish_task", description: "Завершить задачу и дать отчёт. Вызывай, только когда результат проверен (сборка/тесты/preview) или когда продолжать невозможно.",
    input_schema: { type: "object", properties: { status: { type: "string", enum: ["success", "partial", "failed"] }, summary: str("что сделано, что проверено, что не сработало") }, required: ["status", "summary"] } }
];

export function openAITools() {
  return TOOL_DEFINITIONS.map((t) => ({ type: "function" as const, name: t.name, description: t.description, parameters: t.input_schema, strict: false }));
}
export function anthropicTools() {
  return TOOL_DEFINITIONS.map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema }));
}
