/** Shared task errors, in their own module so helpers and services can import them without a cycle. */
export class TaskNotFoundError extends Error {
  constructor(message = 'Task not found') { super(message); this.name = 'TaskNotFoundError'; }
}
