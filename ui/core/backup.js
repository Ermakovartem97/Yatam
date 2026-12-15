export async function saveArchive(response,id) {
  const blob=await response.blob();
  const link=document.createElement('a');
  link.download='yatam-'+id+'-'+new Date().toISOString().replaceAll(':','-')+'.yatam';
  link.href=URL.createObjectURL(blob);
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}
