-- Saves the covers of some albums as picture files. Changes nothing in Music.
-- Each line of the list: place in the library, the song's own ID, file name.
on run argv
	set todo to paragraphs of (read POSIX file (item 1 of argv) as «class utf8»)
	set AppleScript's text item delimiters to tab
	tell application "Music"
		if not running then
			launch
			delay 20
		end if
		repeat with l in todo
			if length of l > 0 then
				set {i, pid, k} to text items of l
				try
					set t to track (i as integer) of library playlist 1
					if persistent ID of t is not pid then set t to first track of library playlist 1 whose persistent ID is pid
					set pic to raw data of artwork 1 of t
					set f to open for access POSIX file ((item 2 of argv) & "/" & k & ".img") with write permission
					write pic to f
					close access f
				on error
					try
						close access f
					end try
				end try
			end if
		end repeat
	end tell
end run
