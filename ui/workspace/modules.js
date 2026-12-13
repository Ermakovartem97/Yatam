import inbox from '../modules/inbox.js';
import flows from '../modules/flows.js';
import overview from '../modules/overview.js';
import projects from '../modules/projects.js';
import tasks from '../modules/tasks.js';
import ideas from '../modules/ideas.js';
import finance from '../modules/finance.js';
import documents from '../modules/documents.js';
import skills from '../modules/skills.js';
import notes from '../modules/notes.example.js';

// Add a module here. Set enabled: false to disable a built-in without losing its data.
export const modules = [overview, inbox, projects, tasks, ideas, finance, documents, skills, flows, notes];
