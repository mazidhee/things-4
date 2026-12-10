import Foundation

/// Routes behind the workspace's Undo and search.
extension ThingsAPI {
    /// POST /v1/tasks/:id/restore — takes a to-do or project out of the Trash, back to how it was:
    /// `status` (open, completed, canceled; default open). Its project must be restored first to keep it inside.
    static func restoreTask(_ id: String, _ params: [String: Any]) throws -> TaskItem {
        let store = TaskStore.shared
        guard var task = store.task(id) else { throw Failure("No to-do with that id.", status: 404) }
        guard task.status == .trashed else { return task }
        let status = (params["status"] as? String).flatMap(TaskStatus.init(rawValue:)) ?? .open
        task.status = status == .trashed ? .open : status
        if task.status == .open { task.completedAt = nil } else if task.completedAt == nil { task.completedAt = Date() }
        if let projectID = task.projectID, store.task(projectID)?.status == .trashed {
            task.projectID = nil
            task.headingID = nil
        }
        store.update(task)
        return store.task(id) ?? task
    }

    /// GET /v1/search?q= — database rows and page text matching q (to-dos and titles are searched in the interface).
    static func search(_ query: [String: Any]) -> [String: Any] {
        let q = (query["q"] as? String) ?? ""
        return ["rows": TaskStore.shared.searchRows(q), "pages": TaskStore.shared.searchPageText(q)]
    }
}
