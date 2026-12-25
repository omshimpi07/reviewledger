import { createRoot } from 'react-dom/client'
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router-dom'
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import { Workspace } from './Workspace.js'
import { Projects } from './Projects.js'
import { App } from './App.js'

const router = createBrowserRouter([
  {path:'/status',element:<App/>},
  {path:'/projects/:id/findings/:findingId?',element:<Workspace/>},
  {path:'/projects',element:<Projects/>},
  {path:'*',element:<Navigate to="/projects" replace/>}
])
createRoot(document.getElementById('root')!).render(<RouterProvider router={router}/>)
