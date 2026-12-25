declare module '*.md' {
  const sections: Record<string, { title: string; body: string }>
  export default sections
}
