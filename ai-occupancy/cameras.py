from camera import list_cameras


def main():
    found = list_cameras()
    if not found:
        print("No camera returned a frame.")
        print("Allow Camera access for Terminal or Cursor, then run this again.")
        return
    for camera in found:
        print(f"index {camera['index']}: {camera['width']}x{camera['height']}")
    print("Use the index of the MacBook camera when you register it in Room occupancy.")


if __name__ == "__main__":
    main()
