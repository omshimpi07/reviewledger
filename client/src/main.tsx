import { createRoot } from 'react-dom/client'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import { Projects } from './Projects.js'
import { App } from './App.js'

createRoot(document.getElementById('root')!).render(
  <BrowserRouter><Routes><Route path="/projects" element={<Projects />} /><Route path="*" element={<App />} /></Routes></BrowserRouter>
)
