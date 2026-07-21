# Timelines Spec

## Intro

This document specifies the product requirements for the timelines app.

The app will enable users to quickly and easily create timeline charts.

The basic user interface resembles a table or editing timeline, with multiple "tracks" as rows and datetime markers along the X-axis. 

## requirements

The app should accept any valid datetime, displaying them in a logical order.

The ends of the timeline should automatically adjust based on the earliest and latest regions.

Users should be able to add and remove empty tracks.

Users should be able to optionally label tracks.

Users should be able to click and drag to create new regions in a track.

Users should be able to label regions.

Region labels should be displayed directly on the region, if the text fits.

Users should be able to grab handles on the edge of a region to precisely adjust the boundaries.

Users should be able to click and drag in the interior of a region to move the whole region.

Users should be able to right-click a region to edit its color, label, and enter exact start and end datetimes.

Users should be able to specify the color of a region.

Users should be able to specify labels associated with colors.

Labels associated with colors should appear in a legend above the timeline.

When hovering over a region, other regions of the same color should be highlighted, and regions of other colors should be faded.

When hovering over a region, a tooltip should display the region's label, exact start and end datetime, and the labels of its color and track (if present).

The app must be implemented in vanilla Javascript.

The app should support dark and light mode based on system settings.

Performance is an important consideration. All interactions should feel blazingly fast.




