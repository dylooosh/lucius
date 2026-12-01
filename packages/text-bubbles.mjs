// Model paragraph boundaries determine text bubbles. Never cut by character
// count, cap a reply at two bubbles, or alter spoken replies.
export function paragraphBubbles(templates){
 if(!Array.isArray(templates)||templates.some(value=>typeof value!=='string'))throw Error('invalid_reply');
 return templates.flatMap(text=>text.split(/\r?\n[\t ]*\r?\n(?:[\t ]*\r?\n)*/).map(paragraph=>paragraph.trim()).filter(Boolean));
}
