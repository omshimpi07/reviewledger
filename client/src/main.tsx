import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Routes, Route } from 'react-router-dom'
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import { Workspace } from './Workspace.js'
import { Projects } from './Projects.js'
import { App } from './App.js'

createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <Routes>
      <Route path="/status" element={<App />} />
      <Route path="/projects/:id/findings/:findingId?" element={<Workspace />} />
      <Route path="/projects" element={<Projects />} />
      <Route path="*" element={<Navigate to="/projects" replace />} />
    </Routes>
  </BrowserRouter>
)
