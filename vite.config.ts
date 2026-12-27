import {defineConfig} from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    target: 'es2022',
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'editor-core', priority:2, test: /node_modules\/(@lezer\/(common|highlight|lr)|@codemirror\/(state|view|language|commands|autocomplete|search|lint))\// },
            { name: 'syntax', test: /node_modules\/(@lezer\/(javascript|json|python|xml)|@codemirror\/(lang-\w+|legacy-modes))\// },
            { name: 'terminal-webgl', priority: 2, test: /node_modules\/@xterm\/addon-webgl\// },
            { name: 'terminal', test: /node_modules\/@xterm\// },
            { name: 'react', test: /node_modules\/(react|react-dom|scheduler)\// },
          ],
        },
      },
    },
  },
})
